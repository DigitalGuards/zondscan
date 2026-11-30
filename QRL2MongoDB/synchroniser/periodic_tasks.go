package synchroniser

import (
	"QRL2MongoDB/configs"
	"QRL2MongoDB/db"
	"QRL2MongoDB/models"
	"QRL2MongoDB/rpc"
	"QRL2MongoDB/services"
	"QRL2MongoDB/utils"
	"context"
	"fmt"
	"strconv"
	"sync"
	"time"

	"go.uber.org/zap"
)

// runPeriodicTask runs a task at regular intervals with panic recovery.
// The goroutine returns promptly once stopCh is closed so a graceful
// shutdown does not start new work while in-flight DB ops are draining.
func runPeriodicTask(task func(), interval time.Duration, taskName string, stopCh <-chan struct{}) {
	startBackgroundWorker(func() {
		configs.Logger.Info("Starting periodic task",
			zap.String("task", taskName),
			zap.Duration("interval", interval))

		// Run immediately on start
		runTaskWithRetry(task, taskName, stopCh)

		ticker := time.NewTicker(interval)
		defer ticker.Stop()

		for {
			select {
			case <-ticker.C:
				runTaskWithRetry(task, taskName, stopCh)
			case <-stopCh:
				configs.Logger.Info("Stopping periodic task on shutdown signal",
					zap.String("task", taskName))
				return
			}
		}
	})
}

// runTaskWithRetry executes a task with retry logic on failure
func runTaskWithRetry(task func(), taskName string, stopCh <-chan struct{}) {
	maxAttempts := 5
	attempt := 1

	for attempt <= maxAttempts {
		select {
		case <-stopCh:
			return
		default:
		}

		configs.Logger.Debug("Running periodic task",
			zap.String("task", taskName),
			zap.Int("attempt", attempt))

		func() {
			defer func() {
				if r := recover(); r != nil {
					configs.Logger.Error("Task panicked",
						zap.String("task", taskName),
						zap.Any("error", r))
				}
			}()
			task()
			// Only mark as complete if no panic occurred
			configs.Logger.Debug("Completed periodic task",
				zap.String("task", taskName),
				zap.Int("attempt", attempt))
			attempt = maxAttempts + 1 // Exit loop on success
		}()

		if attempt <= maxAttempts {
			delay := time.Duration(1<<uint(attempt-1)) * time.Second
			configs.Logger.Warn("Retrying task after failure",
				zap.String("task", taskName),
				zap.Int("attempt", attempt),
				zap.Duration("delay", delay))
			select {
			case <-stopCh:
				return
			case <-time.After(delay):
			}
			attempt++
		}
	}
}

const pendingTokenQueueInterval = 30 * time.Second

func processQueuedTokenContracts(stopCh ...<-chan struct{}) error {
	lockChainMutation()
	defer chainMutationMu.Unlock()
	if len(stopCh) > 0 && stopCh[0] != nil {
		select {
		case <-stopCh[0]:
			return nil
		default:
		}
	}
	return db.ProcessTokenTransfersFromTransactions(stopCh...)
}

// StartPendingTokenQueueJob keeps retryable legacy receipt validation moving
// when the canonical chain is quiet. Every pass is a registered writer and
// runs inside the same mutation boundary as block ingestion and rollback.
func StartPendingTokenQueueJob(stopCh <-chan struct{}) {
	if !startPendingTokenQueueJob(
		stopCh,
		pendingTokenQueueInterval,
		func() error { return processQueuedTokenContracts(stopCh) },
	) {
		configs.Logger.Warn("Pending token queue worker was not started during shutdown")
	}
}

func startPendingTokenQueueJob(
	stopCh <-chan struct{},
	interval time.Duration,
	process func() error,
) bool {
	return startBackgroundWorker(func() {
		configs.Logger.Info("Starting pending token queue worker",
			zap.Duration("interval", interval))
		ticker := time.NewTicker(interval)
		defer ticker.Stop()

		run := func() {
			if err := process(); err != nil {
				configs.Logger.Error("Queued token processing completed with retryable failures",
					zap.Error(err))
			}
		}
		run()

		for {
			select {
			case <-ticker.C:
				run()
			case <-stopCh:
				configs.Logger.Info("Stopping pending token queue worker on shutdown signal")
				return
			}
		}
	})
}

// StartContractReprocessingJob starts a background job to periodically reprocess
// incomplete contracts. The goroutine returns once stopCh is closed so a
// graceful shutdown does not start a new reprocess pass while in-flight work
// is draining.
//
// Scheduler owned by the synchroniser; the work function is
// db.ReprocessIncompleteContracts. Semantics: run immediately, then every
// hour, exiting on stopCh.
func StartContractReprocessingJob(stopCh <-chan struct{}) {
	startBackgroundWorker(func() {
		ticker := time.NewTicker(1 * time.Hour)
		defer ticker.Stop()

		for {
			configs.Logger.Info("Starting contract reprocessing job")

			// Run RPC probes outside chainMutationMu so live block sync and
			// rollbacks are never stalled; acquire the mutation lock only for
			// each short Mongo write.
			err := db.ReprocessIncompleteContractsWithStop(stopCh, func(c models.ContractInfo) error {
				lockChainMutation()
				defer chainMutationMu.Unlock()
				return db.StoreContract(c)
			})
			if err != nil {
				configs.Logger.Error("Contract reprocessing job failed", zap.Error(err))
			}

			// Wait for 1 hour before next run, or exit early on shutdown.
			select {
			case <-ticker.C:
			case <-stopCh:
				configs.Logger.Info("Stopping contract reprocessing job on shutdown signal")
				return
			}
		}
	})
}

// StartWalletCountSync starts a goroutine that syncs wallet count every 4 hours.
// The goroutine returns once stopCh is closed so a graceful shutdown does not
// start a new count while in-flight work is draining.
//
// Scheduler owned by the synchroniser; the work function is
// db.SyncWalletCount. Semantics: run immediately, then every 4 hours,
// exiting on stopCh.
func StartWalletCountSync(stopCh <-chan struct{}) {
	configs.Logger.Info("Initializing wallet count sync service")
	startBackgroundWorker(func() {
		ticker := time.NewTicker(4 * time.Hour)
		defer ticker.Stop()

		// Do an initial count immediately
		configs.Logger.Info("Performing initial wallet count sync")
		if err := db.SyncWalletCount(); err != nil {
			configs.Logger.Error("Failed initial wallet count sync", zap.Error(err))
		}

		// Then sync every 4 hours
		configs.Logger.Info("Starting periodic wallet count sync (every 4 hours)")
		for {
			select {
			case <-ticker.C:
				if err := db.SyncWalletCount(); err != nil {
					configs.Logger.Error("Failed wallet count sync", zap.Error(err))
				}
			case <-stopCh:
				configs.Logger.Info("Stopping wallet count sync on shutdown signal")
				return
			}
		}
	})
}

// processBlockPeriodically checks for new blocks and processes them
func processBlockPeriodically() {
	configs.Logger.Info("Starting block processing check")

	// Process the latest block
	latestBlock, err := rpc.GetLatestBlock()
	if err != nil {
		configs.Logger.Error("Failed to get latest block", zap.Error(err))
		return
	}

	// Collections and the genesis block are guaranteed by Sync() before this
	// loop starts, so no initialization branch is needed here. A sync state
	// of "0x0" (fresh chain, only genesis stored) falls through to the
	// normal path and starts processing at block 0x1.
	lastProcessedBlock := db.GetLastKnownBlockNumber()

	// Log both states to help diagnose issues
	configs.Logger.Info("Block sync status",
		zap.String("lastProcessedBlock", lastProcessedBlock),
		zap.String("latestNetworkBlock", latestBlock))

	// Check if we need to process any blocks at all
	if utils.CompareHexNumbers(latestBlock, lastProcessedBlock) <= 0 {
		configs.Logger.Info("No new blocks to process",
			zap.String("latest_db", lastProcessedBlock),
			zap.String("latest_node", latestBlock))
		return
	}

	// Check if we're more than BatchSyncThreshold blocks behind
	lastProcessedBlockNum := utils.HexToInt(lastProcessedBlock).Int64()
	latestBlockNum := utils.HexToInt(latestBlock).Int64()

	if shouldUseBatchSync(lastProcessedBlockNum, latestBlockNum) {
		configs.Logger.Info("More than BatchSyncThreshold blocks behind, switching to batch sync",
			zap.Int64("lastProcessedBlock", lastProcessedBlockNum),
			zap.Int64("latestBlock", latestBlockNum),
			zap.Int("threshold", BatchSyncThreshold))

		// Use batch sync for faster processing
		nextBlock := utils.AddHexNumbers(lastProcessedBlock, "0x1")
		confirmedEnd, syncErr := batchSync(nextBlock, latestBlock)
		if utils.CompareHexNumbers(confirmedEnd, nextBlock) >= 0 {
			configs.Logger.Info("Processing token transfers for confirmed batch prefix",
				zap.String("from", nextBlock),
				zap.String("to", confirmedEnd))
			ProcessTokensAfterInitialSync(nextBlock, confirmedEnd)
		}
		if syncErr != nil {
			configs.Logger.Error("Periodic batch sync stopped before the requested head",
				zap.String("confirmed_end", confirmedEnd),
				zap.String("requested_end", latestBlock),
				zap.Error(syncErr))
			return
		}

		// Update lastProcessedBlock to reflect what's actually been synced
		// This is important for consistent state tracking
		lastProcessedBlock = db.GetLastKnownBlockNumber()
		configs.Logger.Info("After batch sync, last synced block is now",
			zap.String("lastProcessedBlock", lastProcessedBlock))
	} else {
		// Process blocks one by one when fewer than BatchSyncThreshold blocks behind
		nextBlock := utils.AddHexNumbers(lastProcessedBlock, "0x1")
		configs.Logger.Info("Processing new blocks",
			zap.String("from", nextBlock),
			zap.String("to", latestBlock))

		// Process blocks one by one
		currentBlock := nextBlock
		failedBlocksInRun := make([]string, 0)

		for utils.CompareHexNumbers(currentBlock, latestBlock) <= 0 {
			configs.Logger.Info("Processing block", zap.String("blockNumber", currentBlock))

			// Process the block and check for failure
			result := processSubsequentBlocks(currentBlock)
			if result == "" {
				// Stop at the first unresolved height so later companions and
				// token state cannot move past a canonical gap.
				configs.Logger.Warn("Block processing failed; stopping at confirmed prefix",
					zap.String("blockNumber", currentBlock))
				failedBlocksInRun = append(failedBlocksInRun, currentBlock)
				break
			}

			// processSubsequentBlocks returns the next block to process. On a
			// clean success that is currentBlock+1. On a reorg or a
			// missing-parent it returns an EARLIER block (the parent), having
			// rolled back the stale data, so the loop must resume from there
			// instead of blindly advancing +1. Detect the forward-success case
			// by comparing the returned value to currentBlock+1.
			expectedNext := utils.AddHexNumbers(currentBlock, "0x1")
			if result != expectedNext {
				// Rollback / re-sync requested: jump to the returned block. Do
				// NOT run token processing or clear failure tracking for the
				// current block; it was not advanced past.
				configs.Logger.Warn("Re-sync point returned (rollback or missing parent), resuming from earlier block",
					zap.String("from_block", currentBlock),
					zap.String("resume_block", result))
				currentBlock = result
				continue
			}

			// Clear any previous failure tracking on success
			clearFailedBlock(currentBlock)

			if err := ProcessTokenTransfersForBlock(currentBlock); err != nil {
				configs.Logger.Error("Token block remains queued after immediate processing",
					zap.String("blockNumber", currentBlock),
					zap.Error(err))
			}

			// Move to next block (== result on the success path)
			currentBlock = result
		}

		// Attempt to fill any failed blocks from this run
		if len(failedBlocksInRun) > 0 {
			configs.Logger.Info("Attempting to fill failed blocks from this run",
				zap.Int("count", len(failedBlocksInRun)))
			filled := fillGaps(failedBlocksInRun)
			configs.Logger.Info("Filled failed blocks",
				zap.Int("filled", len(filled)),
				zap.Int("remaining", len(failedBlocksInRun)-len(filled)))
			for _, blockNumber := range filled {
				if err := ProcessTokenTransfersForBlock(blockNumber); err != nil {
					configs.Logger.Error("Filled-gap token block remains queued",
						zap.String("blockNumber", blockNumber),
						zap.Error(err))
				}
			}
		}

		// Process all token transfers in batch after all blocks are processed
		tokenQueueErr := processQueuedTokenContracts()
		if tokenQueueErr != nil {
			configs.Logger.Error("Queued token processing completed with retryable failures",
				zap.Error(tokenQueueErr))
		}
		configs.Logger.Info("Completed individual block processing and token queue pass")

		// Update lastProcessedBlock after individual processing
		lastProcessedBlock = db.GetLastKnownBlockNumber()
		configs.Logger.Info("After individual block processing, last synced block is now",
			zap.String("lastProcessedBlock", lastProcessedBlock))
	}
}

func shouldUseBatchSync(lastProcessedBlockNum, latestBlockNum int64) bool {
	return latestBlockNum-lastProcessedBlockNum > BatchSyncThreshold
}

// updateDataPeriodically updates market data, wallet counts, and other statistics.
// Honors stopCh so CoinGecko retry backoffs cancel promptly during shutdown.
func updateDataPeriodically(stopCh <-chan struct{}) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	if stopCh != nil {
		go func() {
			select {
			case <-stopCh:
				cancel()
			case <-ctx.Done():
			}
		}()
	}

	// Update market data
	configs.Logger.Info("Updating CoinGecko data...")
	db.PeriodicallyUpdateCoinGeckoDataContext(ctx)
	if ctx.Err() != nil {
		return
	}

	// Update wallet count
	configs.Logger.Info("Counting wallets...")
	db.CountWallets()

	// Update total circulating supply (writes the totalBalance document the
	// backend's supply endpoint reads)
	configs.Logger.Info("Updating total circulating supply...")
	db.UpdateTotalBalance()

	// Update transaction volume
	configs.Logger.Info("Calculating daily transaction volume...")
	db.GetDailyTransactionVolume()

	// Update block size collection
	configs.Logger.Info("Updating block sizes collection...")
	if err := db.UpdateBlockSizeCollection(); err != nil {
		configs.Logger.Error("Failed to update block sizes", zap.Error(err))
	} else {
		configs.Logger.Info("Successfully updated block sizes collection")
	}

	// Update gas-history timeseries used by /gas page and home stats.
	// Idempotent and bounded by GasHistoryRetention.
	configs.Logger.Info("Updating gas history collection...")
	if err := db.UpdateGasHistory(); err != nil {
		configs.Logger.Error("Failed to update gas history", zap.Error(err))
	}
}

// singleBlockInsertion starts continuous block monitoring with periodic tasks.
// Each periodic goroutine watches stopCh so a graceful shutdown stops them
// from starting new work; wg.Wait then returns once they have all exited,
// which lets Sync() (and therefore main.go's doneCh) complete cleanly.
func singleBlockInsertion(stopCh <-chan struct{}) {
	configs.Logger.Info("Starting single block insertion process")
	StartPendingTokenQueueJob(stopCh)

	// Create a wait group to keep the main goroutine alive
	var wg sync.WaitGroup
	wg.Add(3) // Block processing, data updates, gap detection

	// Start periodic block processing task (every 30 seconds)
	go func() {
		defer wg.Done()
		configs.Logger.Info("Starting periodic task",
			zap.String("task", "block_processing"),
			zap.Duration("interval", time.Second*30))

		ticker := time.NewTicker(time.Second * 30)
		defer ticker.Stop()

		// Run immediately on start
		processBlockPeriodically()

		for {
			select {
			case <-ticker.C:
				processBlockPeriodically()
			case <-stopCh:
				configs.Logger.Info("Stopping block processing on shutdown signal")
				return
			}
		}
	}()

	// Start periodic data updates task (every 30 minutes)
	go func() {
		defer wg.Done()
		configs.Logger.Info("Starting periodic task",
			zap.String("task", "data_updates"),
			zap.Duration("interval", time.Minute*30))

		ticker := time.NewTicker(time.Minute * 30)
		defer ticker.Stop()

		// Run immediately on start
		updateDataPeriodically(stopCh)

		for {
			select {
			case <-ticker.C:
				updateDataPeriodically(stopCh)
			case <-stopCh:
				configs.Logger.Info("Stopping data updates on shutdown signal")
				return
			}
		}
	}()

	// Start periodic gap detection task (every 5 minutes)
	go func() {
		defer wg.Done()
		configs.Logger.Info("Starting periodic task",
			zap.String("task", "gap_detection"),
			zap.Duration("interval", time.Minute*5))

		ticker := time.NewTicker(time.Minute * 5)
		defer ticker.Stop()

		// Wait 1 minute before first run to let initial sync settle, but bail
		// out early if a shutdown arrives during that initial delay.
		select {
		case <-time.After(time.Minute):
		case <-stopCh:
			configs.Logger.Info("Stopping gap detection on shutdown signal")
			return
		}

		for {
			select {
			case <-ticker.C:
				detectAndFillGapsPeriodically()
			case <-stopCh:
				configs.Logger.Info("Stopping gap detection on shutdown signal")
				return
			}
		}
	}()

	// Keep the main goroutine alive until every periodic task has stopped.
	wg.Wait()
}

// syncValidators fetches a live set at the observed beacon head slot.
func syncValidators(ctx context.Context) error {
	head, err := chainClock.beacon.ChainHead(ctx)
	if err != nil {
		return fmt.Errorf("read beacon head: %w", err)
	}
	if err := slotAssignmentMutation(ctx, func(ctx context.Context) error { return services.StoreEpochInfo(ctx, head) }); err != nil {
		return err
	}
	slot, err := strconv.ParseInt(head.HeadSlot, 10, 64)
	if err != nil {
		return err
	}
	validators, err := chainClock.beacon.ValidatorsAtSlot(ctx, slot)
	if err != nil {
		return err
	}
	return slotAssignmentMutation(ctx, func(ctx context.Context) error { return services.StoreValidators(ctx, validators, head.HeadEpoch) })
}

func StartValidatorSync(stopCh <-chan struct{}) {
	chainClock.startWorker(stopCh, "Validator snapshot", func(ctx context.Context) (bool, error) {
		return false, syncValidators(ctx)
	})
}
