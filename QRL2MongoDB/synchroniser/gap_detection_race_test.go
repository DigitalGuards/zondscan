package synchroniser

import (
	"errors"
	"sync"
	"testing"
)

func TestTrackAndClearFailedBlockConcurrentSafe(t *testing.T) {
	var wg sync.WaitGroup
	for i := 0; i < 16; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for j := 0; j < 50; j++ {
				trackFailedBlock("0x2a", errors.New("boom"))
				if j%10 == 0 {
					clearFailedBlock("0x2a")
				}
			}
		}()
	}
	wg.Wait()
	clearFailedBlock("0x2a")
}
