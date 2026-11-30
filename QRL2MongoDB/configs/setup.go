package configs

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
	"go.uber.org/zap"
)

// DB is the shared MongoDB client. It is nil until ConnectDB succeeds;
// nothing in this package connects at import time, so tests can import
// configs (directly or transitively) without a live MongoDB.
var DB *mongo.Client

var (
	connectOnce   sync.Once
	connectErr    error
	bootstrapOnce sync.Once
	bootstrapErr  error
)

// ConnectDB connects to MongoDB and binds package-level collection handles.
// It performs no database bootstrap writes. Canonical writers must acquire the
// exclusive syncer lease before calling BootstrapDB.
func ConnectDB() error {
	connectOnce.Do(func() {
		connectErr = connect()
	})
	return connectErr
}

func connect() error {
	uri := EnvMongoURI()
	if uri == "" {
		// The one fail-fast point for a missing MONGOURI: a clear, actionable
		// message instead of an opaque driver error.
		return fmt.Errorf("required environment variable MONGOURI is not set")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	client, err := mongo.Connect(ctx, options.Client().ApplyURI(uri))
	if err != nil {
		return err
	}

	//ping the database
	if err := client.Ping(ctx, nil); err != nil {
		_ = client.Disconnect(ctx)
		return err
	}
	if err := validateTransactionTopology(ctx, client); err != nil {
		_ = client.Disconnect(ctx)
		return err
	}
	Logger.Info("Connected to MongoDB")

	DB = client
	bindCollections(client)
	return nil
}

// BootstrapDB initializes validators, collections, indexes, and seed rows.
// It is separate from ConnectDB so every bootstrap mutation runs while the
// caller holds the exclusive chain-indexer lease.
func BootstrapDB() error {
	bootstrapOnce.Do(func() {
		if DB == nil {
			bootstrapErr = fmt.Errorf("bootstrap database: MongoDB is not connected")
			return
		}
		bootstrapErr = bootstrap(DB)
	})
	return bootstrapErr
}

func bootstrap(client *mongo.Client) error {
	var err error

	// Initialize collections with validators
	db := client.Database("qrldata-z")

	// Daily Transactions Volume
	volumeValidator := bson.M{
		"$jsonSchema": bson.M{
			"bsonType": "object",
			"required": []string{"volume", "timestamp"},
			"properties": bson.M{
				"volume": bson.M{
					"bsonType":    "double",
					"description": "transaction volume in QRL",
				},
				"timestamp": bson.M{
					"bsonType":    "string",
					"description": "block timestamp as hex string",
				},
				"transferCount": bson.M{
					"bsonType":    "int",
					"description": "number of transfers in the period",
				},
			},
		},
	}
	ensureCollection(db, "dailyTransactionsVolume", volumeValidator)

	// CoinGecko Data (current price)
	coingeckoValidator := bson.M{
		"$jsonSchema": bson.M{
			"bsonType": "object",
			"required": []string{"marketCapUSD", "priceUSD", "lastUpdated"},
			"properties": bson.M{
				"marketCapUSD": bson.M{
					"bsonType":    "double",
					"description": "must be a double and is required",
				},
				"priceUSD": bson.M{
					"bsonType":    "double",
					"description": "must be a double and is required",
				},
				"volumeUSD": bson.M{
					"bsonType":    "double",
					"description": "24h trading volume in USD",
				},
				"lastUpdated": bson.M{
					"bsonType":    "date",
					"description": "must be a date and is required",
				},
			},
		},
	}
	ensureCollection(db, "coingecko", coingeckoValidator)

	// Price History (historical snapshots)
	priceHistoryValidator := bson.M{
		"$jsonSchema": bson.M{
			"bsonType": "object",
			"required": []string{"timestamp", "priceUSD"},
			"properties": bson.M{
				"timestamp": bson.M{
					"bsonType":    "date",
					"description": "must be a date and is required",
				},
				"priceUSD": bson.M{
					"bsonType":    "double",
					"description": "must be a double and is required",
				},
				"marketCapUSD": bson.M{
					"bsonType":    "double",
					"description": "market cap in USD",
				},
				"volumeUSD": bson.M{
					"bsonType":    "double",
					"description": "24h trading volume in USD",
				},
			},
		},
	}
	ensureCollection(db, "priceHistory", priceHistoryValidator)

	// Wallet Count
	walletValidator := bson.M{
		"$jsonSchema": bson.M{
			"bsonType": "object",
			"required": []string{"count"},
			"properties": bson.M{
				"count": bson.M{
					"bsonType":    "long",
					"description": "must be a long/int64 and is required",
				},
			},
		},
	}
	ensureCollection(db, "walletCount", walletValidator)

	// Total Circulating Supply
	circulatingValidator := bson.M{
		"$jsonSchema": bson.M{
			"bsonType": "object",
			"required": []string{"circulating"},
			"properties": bson.M{
				"circulating": bson.M{
					"bsonType":    "string",
					"description": "must be a string and is required",
				},
			},
		},
	}
	ensureCollection(db, "totalCirculatingSupply", circulatingValidator)

	// Token Balances
	//
	// Phase 2 adds optional `tokenID` (decimal uint256) and `tokenStandard`
	// (ERC-20/721/1155) so the same collection stores per-tokenID NFT
	// ownership rows alongside the legacy ERC-20 ones. Both are omitted on
	// ERC-20 rows so the validator keeps them optional.
	tokenBalanceValidator := bson.M{
		"$jsonSchema": bson.M{
			"bsonType": "object",
			"required": []string{"contractAddress", "holderAddress", "balance", "blockNumber", "updatedAt"},
			"properties": bson.M{
				"contractAddress": bson.M{
					"bsonType":    "string",
					"description": "must be a hex string and is required",
				},
				"holderAddress": bson.M{
					"bsonType":    "string",
					"description": "must be a hex string and is required",
				},
				"balance": bson.M{
					"bsonType":    "string",
					"description": "must be a hex string and is required",
				},
				"blockNumber": bson.M{
					"bsonType":    "string",
					"description": "must be a hex string and is required",
				},
				"updatedAt": bson.M{
					"bsonType":    "string",
					"description": "must be a string and is required",
				},
				"tokenID": bson.M{
					"bsonType":    "string",
					"description": "decimal uint256 token id, optional (NFTs only)",
				},
				"tokenStandard": bson.M{
					"bsonType":    "string",
					"description": "ERC-20 | ERC-721 | ERC-1155, optional",
				},
			},
		},
	}
	ensureCollection(db, "tokenBalances", tokenBalanceValidator)

	// Initialize collections
	initializeCollections(db)

	// Initialize sync state collection. Uses its own bounded context: the
	// 10s connect context above may be nearly exhausted by the time the
	// bootstrap reaches this write.
	seedCtx, seedCancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer seedCancel()
	_, err = db.Collection("sync_state").UpdateOne(
		seedCtx,
		bson.M{"_id": "last_synced_block"},
		bson.M{"$setOnInsert": bson.M{"block_number": "0x0"}},
		options.Update().SetUpsert(true),
	)
	if err != nil {
		Logger.Error("Failed to initialize sync state collection", zap.Error(err))
	}

	return nil
}

func validateTransactionTopology(ctx context.Context, client *mongo.Client) error {
	var hello struct {
		SetName string `bson:"setName"`
		Msg     string `bson:"msg"`
	}
	if err := client.Database("admin").RunCommand(ctx, bson.D{{Key: "hello", Value: 1}}).Decode(&hello); err != nil {
		return fmt.Errorf("validate Mongo transaction topology: %w", err)
	}
	if !mongoTopologySupportsTransactions(hello.SetName, hello.Msg) {
		return fmt.Errorf("MongoDB must be a replica set or mongos because reorg rollback is transactional")
	}
	return nil
}

func mongoTopologySupportsTransactions(setName, msg string) bool {
	return strings.TrimSpace(setName) != "" || msg == "isdbgrid"
}

func isNamespaceNotFoundErr(err error) bool {
	var cmdErr mongo.CommandError
	if errors.As(err, &cmdErr) && cmdErr.Code == 26 {
		return true
	}
	return strings.Contains(strings.ToLower(err.Error()), "not found")
}

func ensureCollection(db *mongo.Database, name string, validator bson.M) {
	cmd := bson.D{
		{Key: "collMod", Value: name},
		{Key: "validator", Value: validator},
		{Key: "validationLevel", Value: "strict"},
	}

	err := db.RunCommand(context.Background(), cmd).Err()
	if err != nil {
		// If collection doesn't exist, create it with the validator
		if isNamespaceNotFoundErr(err) {
			opts := options.CreateCollection()
			if validator != nil {
				opts.SetValidator(validator)
			}
			err = db.CreateCollection(context.Background(), name, opts)
			if err != nil {
				Logger.Warn("Could not create collection with validator",
					zap.String("collection", name),
					zap.Error(err))
			} else {
				Logger.Info("Created collection with validator",
					zap.String("collection", name))
			}
		} else {
			Logger.Warn("Could not set up validator",
				zap.String("collection", name),
				zap.Error(err))
		}
	} else {
		Logger.Info("Updated validator for collection",
			zap.String("collection", name))
	}
}

func initializeCollections(db *mongo.Database) {
	// Bound every index/collection setup call inside this function so a
	// stalled MongoDB can't hang syncer startup indefinitely. 60s is
	// generous enough for any single CreateIndex over this dataset; if a
	// build truly takes longer the operation is too big for startup and
	// should be moved offline.
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()

	// tokenBalances indexes are owned by db.InitializeTokenBalancesCollection
	// (called from synchroniser/token_sync.go at syncer startup). Keeping the
	// owner in one place lets the Phase 2 migration drop the legacy 2-tuple
	// unique and replace it with the 3-tuple `(contract, holder, tokenID)`
	// without a second creator racing it on each restart.

	// Initialize pending token contracts collection with compound index
	pendingTokenContractsCollection := db.Collection("pending_token_contracts")
	_, err := pendingTokenContractsCollection.Indexes().CreateOne(
		ctx,
		mongo.IndexModel{
			Keys: bson.D{
				{Key: "contractAddress", Value: 1},
				{Key: "txHash", Value: 1},
			},
			Options: options.Index().SetUnique(true),
		},
	)
	if err != nil {
		// A previously-created index over the same (contractAddress, txHash)
		// keys under a different name (e.g. the named "contract_tx_idx" set
		// by db.InitializePendingTokenContractsCollection) makes Mongo reject
		// this auto-named duplicate with IndexOptionsConflict. That is benign:
		// the index already exists, so do not treat it as an error.
		msg := err.Error()
		if strings.Contains(msg, "IndexOptionsConflict") ||
			strings.Contains(msg, "IndexKeySpecsConflict") ||
			strings.Contains(msg, "already exists") {
			Logger.Info("Pending token contracts unique index already exists, skipping")
		} else {
			Logger.Error("Failed to create index for pending token contracts collection", zap.Error(err))
		}
	}

	// Also add index on the processed field for efficient querying
	_, err = pendingTokenContractsCollection.Indexes().CreateOne(
		ctx,
		mongo.IndexModel{
			Keys:    bson.D{{Key: "processed", Value: 1}},
			Options: options.Index().SetName("processed_idx"),
		},
	)
	if err != nil {
		Logger.Error("Failed to create processed index for pending token contracts collection", zap.Error(err))
	}

	// Normalize legacy work rows before the claim query switches to the exact
	// processed=false predicate. Completed rows receive a retention timestamp so
	// the queue does not grow forever across historical replays.
	if _, err = pendingTokenContractsCollection.UpdateMany(
		ctx,
		bson.M{"processed": bson.M{"$exists": false}},
		bson.M{"$set": bson.M{"processed": false}},
	); err != nil {
		Logger.Error("Failed to normalize legacy pending token work rows", zap.Error(err))
	}
	if _, err = pendingTokenContractsCollection.UpdateMany(
		ctx,
		bson.M{
			"processed":   true,
			"processedAt": bson.M{"$exists": false},
		},
		bson.M{"$currentDate": bson.M{"processedAt": true}},
	); err != nil {
		Logger.Error("Failed to timestamp legacy completed token work rows", zap.Error(err))
	}

	_, err = pendingTokenContractsCollection.Indexes().CreateMany(ctx, []mongo.IndexModel{
		{
			Keys: bson.D{
				{Key: "processed", Value: 1},
				{Key: "nextAttemptAt", Value: 1},
				{Key: "processingUntil", Value: 1},
				{Key: "createdAt", Value: 1},
				{Key: "_id", Value: 1},
			},
			Options: options.Index().SetName("pending_token_claim_idx"),
		},
		{
			Keys: bson.D{{Key: "processedAt", Value: 1}},
			Options: options.Index().
				SetName("pending_token_completed_ttl_idx").
				SetExpireAfterSeconds(30 * 24 * 60 * 60),
		},
	})
	if err != nil {
		Logger.Error("Failed to create pending token claim or retention indexes", zap.Error(err))
	}

	// tokenTransfers indexes are owned by db.InitializeTokenTransfersCollection
	// (called from synchroniser.InitializeTokenCollections at startup). Creating
	// a duplicate, auto-named set here causes IndexOptionsConflict against the
	// named set declared in db/indexes.go, which aborts the entire
	// CreateMany in the proper init, including the (txHash, contract, logIndex,
	// tokenID) unique that ERC-1155 TransferBatch + ERC-721 batch mint depend on
	// to land more than one row per tx. Leaving that single source of truth in
	// place here keeps the indexes aligned with the model that the writer code
	// actually expects.

	// Initialize CoinGecko collection with empty document
	_, err = db.Collection("coingecko").UpdateOne(
		ctx,
		bson.M{},
		bson.M{"$setOnInsert": bson.M{
			"marketCapUSD": 0.0,
			"priceUSD":     0.0,
			"volumeUSD":    0.0,
			"lastUpdated":  time.Now(),
		}},
		options.Update().SetUpsert(true),
	)
	if err != nil {
		Logger.Error("Failed to initialize CoinGecko collection", zap.Error(err))
	}

	// Initialize priceHistory collection with timestamp index for efficient time-range queries
	priceHistoryCollection := db.Collection("priceHistory")
	_, err = priceHistoryCollection.Indexes().CreateOne(
		ctx,
		mongo.IndexModel{
			Keys:    bson.D{{Key: "timestamp", Value: -1}}, // Descending for recent-first queries
			Options: options.Index().SetName("timestamp_desc_idx"),
		},
	)
	if err != nil {
		Logger.Error("Failed to create index for priceHistory collection", zap.Error(err))
	} else {
		Logger.Info("Price history collection initialized with timestamp index")
	}

	// Initialize transfer collection with blockTimestamp index for efficient time-range queries (daily volume)
	transferCollection := db.Collection("transfer")
	_, err = transferCollection.Indexes().CreateOne(
		ctx,
		mongo.IndexModel{
			Keys:    bson.D{{Key: "blockTimestamp", Value: -1}}, // Descending for recent-first queries
			Options: options.Index().SetName("blockTimestamp_desc_idx"),
		},
	)
	if err != nil {
		Logger.Error("Failed to create blockTimestamp index for transfer collection", zap.Error(err))
	} else {
		Logger.Info("Transfer collection initialized with blockTimestamp index")
	}

	// Create and set up the rest of the collections
	ensureCollection(db, "blocks", nil)

	// Add index on blockNumberInt for efficient numeric range queries on blocks.
	// This replaces the old pattern of doing hex string $gte/$lte which produced
	// incorrect lexicographic ordering (e.g. "0x9" > "0x10").
	blocksCollection := db.Collection("blocks")
	_, err = blocksCollection.Indexes().CreateOne(
		ctx,
		mongo.IndexModel{
			Keys:    bson.D{{Key: "blockNumberInt", Value: -1}},
			Options: options.Index().SetName("blockNumberInt_desc_idx").SetUnique(true),
		},
	)
	if err != nil {
		Logger.Warn("Could not create unique block-height index; the offline block migration must upgrade it before startup",
			zap.Error(err))
	} else {
		Logger.Info("Blocks collection initialized with unique blockNumberInt index")
	}
	_, err = blocksCollection.Indexes().CreateOne(
		ctx,
		mongo.IndexModel{
			Keys: bson.D{
				{Key: "ingestionState", Value: 1},
				{Key: "blockNumberInt", Value: -1},
			},
			Options: options.Index().SetName("ingestionState_blockNumberInt_idx"),
		},
	)
	if err != nil {
		Logger.Error("Failed to create completed-block visibility index", zap.Error(err))
	}
	_, err = blocksCollection.Indexes().CreateOne(
		ctx,
		mongo.IndexModel{
			Keys: bson.D{
				{Key: "ingestionState", Value: 1},
				{Key: "tokenIngestionState", Value: 1},
				{Key: "tokenNextAttemptAt", Value: 1},
				{Key: "tokenProcessingUntil", Value: 1},
				{Key: "blockNumberInt", Value: 1},
				{Key: "_id", Value: 1},
			},
			Options: options.Index().SetName("token_ingestion_claim_idx"),
		},
	)
	if err != nil {
		Logger.Error("Failed to create token-ingestion claim index", zap.Error(err))
	}

	ensureCollection(db, "validators", nil)
	ensureCollection(db, "contractCode", nil)
	ensureCollection(db, "transactionByAddress", nil)
	ensureCollection(db, "internalTransactionByAddress", nil)
	ensureCollection(db, "contracts", nil)
	ensureCollection(db, "addresses", nil)

	// Create unique index on addresses.id to prevent duplicate entries from concurrent upserts
	addressesCollection := db.Collection("addresses")
	_, err = addressesCollection.Indexes().CreateOne(
		ctx,
		mongo.IndexModel{
			Keys:    bson.D{{Key: "id", Value: 1}},
			Options: options.Index().SetName("addresses_id_unique_idx").SetUnique(true),
		},
	)
	if err != nil {
		Logger.Warn("Could not create unique index on addresses.id (duplicates may exist, run dedup)", zap.Error(err))
	} else {
		Logger.Info("Addresses collection initialized with unique id index")
	}
	ensureCollection(db, "walletCount", nil)
	ensureCollection(db, "dailyTransactionsVolume", nil)
	ensureCollection(db, "totalCirculatingSupply", nil)
	ensureCollection(db, "sync_state", nil)
	ensureCollection(db, BALANCE_RECONCILIATIONS_COLLECTION, nil)

	// Reorg rollback enqueues exact native and token balance keys in this
	// collection. _id is deterministic, while availableAt combines retry and
	// crash-recovery eligibility. This index serves the server-time claim sort.
	balanceReconciliations := db.Collection(BALANCE_RECONCILIATIONS_COLLECTION)
	_, err = balanceReconciliations.Indexes().CreateOne(ctx, mongo.IndexModel{
		Keys: bson.D{
			{Key: "availableAt", Value: 1},
			{Key: "createdAt", Value: 1},
			{Key: "_id", Value: 1},
		},
		Options: options.Index().SetName("balance_reconciliations_available_idx"),
	})
	if err != nil {
		Logger.Warn("Could not create balance reconciliation queue index", zap.Error(err))
	}

	// Create indexes on the validators collection for per-document lookup.
	validatorsCollection := db.Collection("validators")
	_, err = validatorsCollection.Indexes().CreateMany(ctx, []mongo.IndexModel{
		{
			Keys:    bson.D{{Key: "publicKeyHex", Value: 1}},
			Options: options.Index().SetName("validators_pubkey_idx"),
		},
		{
			Keys:    bson.D{{Key: "status", Value: 1}},
			Options: options.Index().SetName("validators_status_idx"),
		},
		{
			Keys:    bson.D{{Key: "effectiveBalance", Value: -1}},
			Options: options.Index().SetName("validators_balance_desc_idx"),
		},
	})
	if err != nil {
		Logger.Warn("Could not create validators collection indexes", zap.Error(err))
	}

	// Indexes on pending_transactions. The backend paginates by {status, createdAt}
	// (`/pending-transactions` and the homepage poll) and the syncer cleans by
	// lastSeen (`CleanupOldPendingTransactions`); both were doing collection scans
	// before. Compound + single keys here are sized for the access pattern, not
	// for general flexibility.
	pendingTransactionsCollection := db.Collection(PENDING_TRANSACTIONS_COLLECTION)
	_, err = pendingTransactionsCollection.Indexes().CreateMany(ctx, []mongo.IndexModel{
		{
			Keys:    bson.D{{Key: "status", Value: 1}, {Key: "createdAt", Value: -1}},
			Options: options.Index().SetName("pending_status_createdAt_idx"),
		},
		{
			Keys:    bson.D{{Key: "lastSeen", Value: 1}},
			Options: options.Index().SetName("pending_lastSeen_idx"),
		},
	})
	if err != nil {
		Logger.Warn("Could not create pending_transactions indexes", zap.Error(err))
	}

	// validator_history sorts by epochInt -1 on the public /epochs listing.
	validatorHistoryCollection := db.Collection(VALIDATOR_HISTORY_COLLECTION)
	_, err = validatorHistoryCollection.Indexes().CreateOne(ctx, mongo.IndexModel{
		Keys:    bson.D{{Key: "epochInt", Value: -1}},
		Options: options.Index().SetName("validator_history_epochInt_desc_idx"),
	})
	if err != nil {
		Logger.Warn("Could not create validator_history.epochInt index", zap.Error(err))
	}

	// gasHistory retention sweep and /gas/history time-range reads query timestamp.
	gasHistoryCollection := db.Collection("gasHistory")
	_, err = gasHistoryCollection.Indexes().CreateOne(ctx, mongo.IndexModel{
		Keys:    bson.D{{Key: "timestamp", Value: 1}},
		Options: options.Index().SetName("gas_history_timestamp_asc"),
	})
	if err != nil {
		Logger.Warn("Could not create gasHistory.timestamp index", zap.Error(err))
	}

	// Execution-layer indexed collections: withdrawals, eventLogs, tokenApprovals.
	withdrawalsCol := db.Collection("withdrawals")
	_, err = withdrawalsCol.Indexes().CreateMany(ctx, []mongo.IndexModel{
		{
			Keys:    bson.D{{Key: "withdrawalIndex", Value: 1}},
			Options: options.Index().SetName("withdrawals_index_unique").SetUnique(true),
		},
		{
			Keys:    bson.D{{Key: "blockNumberInt", Value: -1}, {Key: "withdrawalIndex", Value: -1}},
			Options: options.Index().SetName("withdrawals_block_desc_idx"),
		},
		{
			Keys:    bson.D{{Key: "address", Value: 1}, {Key: "blockNumberInt", Value: -1}},
			Options: options.Index().SetName("withdrawals_address_block_desc_idx"),
		},
		{
			Keys:    bson.D{{Key: "validatorIndex", Value: 1}, {Key: "blockNumberInt", Value: -1}},
			Options: options.Index().SetName("withdrawals_validator_block_desc_idx"),
		},
		{
			Keys:    bson.D{{Key: "blockNumber", Value: 1}},
			Options: options.Index().SetName("withdrawals_block_hex_idx"),
		},
	})
	if err != nil {
		Logger.Warn("Could not create withdrawals indexes", zap.Error(err))
	}

	eventLogsCol := db.Collection("eventLogs")
	_, err = eventLogsCol.Indexes().CreateMany(ctx, []mongo.IndexModel{
		{
			Keys:    bson.D{{Key: "address", Value: 1}, {Key: "blockNumberInt", Value: -1}, {Key: "logIndexInt", Value: -1}},
			Options: options.Index().SetName("event_logs_address_block_desc_idx"),
		},
		{
			Keys:    bson.D{{Key: "address", Value: 1}, {Key: "topic0", Value: 1}, {Key: "blockNumberInt", Value: -1}},
			Options: options.Index().SetName("event_logs_address_topic0_block_desc_idx"),
		},
		{
			Keys:    bson.D{{Key: "txHash", Value: 1}, {Key: "logIndexInt", Value: 1}},
			Options: options.Index().SetName("event_logs_tx_hash_idx"),
		},
		{
			Keys:    bson.D{{Key: "blockNumber", Value: 1}},
			Options: options.Index().SetName("event_logs_block_hex_idx"),
		},
	})
	if err != nil {
		Logger.Warn("Could not create eventLogs indexes", zap.Error(err))
	}

	tokenApprovalsCol := db.Collection("tokenApprovals")
	_, err = tokenApprovalsCol.Indexes().CreateMany(ctx, []mongo.IndexModel{
		{
			Keys:    bson.D{{Key: "owner", Value: 1}, {Key: "blockNumberInt", Value: -1}, {Key: "logIndexInt", Value: -1}},
			Options: options.Index().SetName("token_approvals_owner_block_desc_idx"),
		},
		{
			Keys:    bson.D{{Key: "tokenAddress", Value: 1}, {Key: "owner", Value: 1}, {Key: "blockNumberInt", Value: -1}},
			Options: options.Index().SetName("token_approvals_token_owner_idx"),
		},
		{
			Keys:    bson.D{{Key: "blockNumber", Value: 1}},
			Options: options.Index().SetName("token_approvals_block_hex_idx"),
		},
	})
	if err != nil {
		Logger.Warn("Could not create tokenApprovals indexes", zap.Error(err))
	}

	beaconDepositsCol := db.Collection(BEACON_DEPOSITS_COLLECTION)
	_, err = beaconDepositsCol.Indexes().CreateMany(ctx, []mongo.IndexModel{
		{
			Keys:    bson.D{{Key: "slot", Value: -1}, {Key: "depositIndex", Value: -1}},
			Options: options.Index().SetName("beacon_deposits_slot_desc_idx"),
		},
		{
			Keys:    bson.D{{Key: "pubkey", Value: 1}, {Key: "slot", Value: -1}},
			Options: options.Index().SetName("beacon_deposits_pubkey_idx"),
		},
		{
			Keys:    bson.D{{Key: "withdrawalRecipient", Value: 1}, {Key: "slot", Value: -1}},
			Options: options.Index().SetName("beacon_deposits_recipient_idx"),
		},
	})
	if err != nil {
		Logger.Warn("Could not create beaconDeposits indexes", zap.Error(err))
	}

	voluntaryExitsCol := db.Collection(VOLUNTARY_EXITS_COLLECTION)
	_, err = voluntaryExitsCol.Indexes().CreateMany(ctx, []mongo.IndexModel{
		{
			Keys:    bson.D{{Key: "exitEpoch", Value: -1}, {Key: "slot", Value: -1}},
			Options: options.Index().SetName("voluntary_exits_epoch_desc_idx"),
		},
		{
			Keys:    bson.D{{Key: "slot", Value: -1}},
			Options: options.Index().SetName("voluntary_exits_slot_desc_idx"),
		},
	})
	if err != nil {
		Logger.Warn("Could not create voluntaryExits indexes", zap.Error(err))
	}

	telemetryCol := db.Collection(BEACON_BLOCK_TELEMETRY_COLLECTION)
	_, err = telemetryCol.Indexes().CreateMany(ctx, []mongo.IndexModel{
		{
			Keys:    bson.D{{Key: "slot", Value: -1}},
			Options: options.Index().SetName("beacon_telemetry_slot_desc_idx").SetUnique(true),
		},
		{
			Keys:    bson.D{{Key: "epoch", Value: -1}, {Key: "slot", Value: -1}},
			Options: options.Index().SetName("beacon_telemetry_epoch_slot_desc_idx"),
		},
		{
			Keys:    bson.D{{Key: "proposerIndex", Value: 1}, {Key: "slot", Value: -1}},
			Options: options.Index().SetName("beacon_telemetry_proposer_slot_desc_idx"),
		},
	})
	if err != nil {
		Logger.Warn("Could not create beaconBlockTelemetry indexes", zap.Error(err))
	}

	syncCommitteesCol := db.Collection(SYNC_COMMITTEES_COLLECTION)
	_, err = syncCommitteesCol.Indexes().CreateOne(ctx, mongo.IndexModel{
		Keys:    bson.D{{Key: "period", Value: -1}},
		Options: options.Index().SetName("sync_committees_period_desc_idx"),
	})
	if err != nil {
		Logger.Warn("Could not create syncCommittees indexes", zap.Error(err))
	}

	Logger.Info("All collections initialized successfully")
}

// Getting database collections
func GetCollection(client *mongo.Client, collectionName string) *mongo.Collection {
	collection := client.Database("qrldata-z").Collection(collectionName)
	return collection
}

// Getter for contracts collection
func GetContractsCollection() *mongo.Collection {
	return GetCollection(DB, CONTRACT_CODE_COLLECTION)
}

// Getter for validator collection
func GetValidatorCollection() *mongo.Collection {
	return GetCollection(DB, VALIDATORS_COLLECTION)
}

// Getter for token balances collection
func GetTokenBalancesCollection() *mongo.Collection {
	return GetCollection(DB, "tokenBalances")
}

// GetTokenTransfersCollection returns the tokenTransfers collection
func GetTokenTransfersCollection() *mongo.Collection {
	// Use GetCollection with explicit collection name
	coll := GetCollection(DB, "tokenTransfers")

	// Log that we're getting a reference to the collection
	Logger.Debug("Getting tokenTransfers collection reference")

	return coll
}

// GetTokenEventDeadLettersCollection returns the durable malformed-event
// audit collection. The bound handle lets integration tests isolate it without
// changing the production database name.
func GetTokenEventDeadLettersCollection() *mongo.Collection {
	if TokenEventDeadLettersCollection != nil {
		return TokenEventDeadLettersCollection
	}
	return GetCollection(DB, TOKEN_EVENT_DEAD_LETTERS_COLLECTION)
}

func GetListCollectionNames(client *mongo.Client) ([]string, error) {
	if client == nil {
		return nil, errors.New("MongoDB client is not initialized")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	result, err := client.Database("qrldata-z").ListCollectionNames(ctx, bson.D{})
	if err != nil {
		if Logger != nil {
			Logger.Error("Failed to list MongoDB collection names", zap.Error(err))
		}
		return nil, err
	}

	return result, nil
}
