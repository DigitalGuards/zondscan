package verification

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"backendAPI/db"
)

// RuntimeCodeSHA256 returns the SHA-256 digest of canonical runtime-code
// bytes. Prefix and hex-letter case are representation details and do not
// change the deployment identity.
func RuntimeCodeSHA256(code string) (string, error) {
	canonical := strings.ToLower(strings.TrimSpace(code))
	canonical = strings.TrimPrefix(canonical, "0x")
	if canonical == "" || canonical == "0" {
		return "", errors.New("runtime code is empty")
	}
	decoded, err := hex.DecodeString(canonical)
	if err != nil {
		return "", fmt.Errorf("decode runtime code: %w", err)
	}
	digest := sha256.Sum256(decoded)
	return hex.EncodeToString(digest[:]), nil
}

// MatchOutcome is the result of comparing fresh-compile bytecode against
// on-chain runtime code. NotFound separates "no contract code at this
// address" from a clean mismatch so the caller can pick the right error
// message.
type MatchOutcome struct {
	Matched         bool
	CompiledLen     int
	OnChainLen      int
	OnChainHex      string // the authoritative runtime code (canonical, no 0x)
	CompiledHex     string // the masked compile output (no 0x)
	DiffByteOffset  int    // first divergent byte (only set when !Matched); -1 = identical prefix, longer side has extra bytes
	NotFound        bool   // true when qrl_getCode returned empty / 0x
	ImmutablesCount int
}

// FetchOnChainCode pulls the authoritative runtime code via qrl_getCode.
// Never trust the syncer's base64-encoded contractCode field for matching:
// the syncer source might lag, and any byte-shape difference between
// "what's actually deployed" and "what the indexer captured" would silently
// invalidate verification.
//
// Transport is delegated to db.NodeRPC so the verifier shares the
// process-wide RPC client (connection pool, timeout policy) and the
// single NODE_URL resolution with every other node caller.
func FetchOnChainCode(ctx context.Context, address string) (string, error) {
	raw, rpcErr, err := db.NodeRPC(ctx, "qrl_getCode", []interface{}{address, "latest"})
	if err != nil {
		return "", err
	}
	if rpcErr != nil {
		return "", fmt.Errorf("node RPC error %d: %s", rpcErr.Code, rpcErr.Message)
	}

	var code string
	if err := json.Unmarshal(raw, &code); err != nil {
		return "", fmt.Errorf("node RPC body: %w", err)
	}
	return code, nil
}

// Match compares freshly-compiled deployedBytecode against authoritative
// on-chain runtime code, masking any `immutable`-backed byte ranges in
// both before comparing.
//
// Hyperion v0.0.2 emits a Solidity-style CBOR metadata trailer at the end
// of the deployed bytecode (last 2 bytes = trailer length, preceding that
// length is a CBOR map carrying the IPFS hash of source metadata + the
// hypc build id). The trailer's IPFS hash mixes in the source file path
// used at compile time, so a verifier that compiles via "Foo.hyp" cannot
// recover the same hash as a deployer that compiled via "contract.hyp"
// even when the source content is byte-identical. We strip the trailer
// from both sides before comparing, the masking step that follows then
// gives us a byte-equal compare of the code body, which is the security-
// relevant payload.
func Match(compiledHex, onChainHex string, immRefs map[string][]ImmutableRange) (MatchOutcome, error) {
	compiledHex = strings.ToLower(strings.TrimPrefix(compiledHex, "0x"))
	onChainHex = strings.ToLower(strings.TrimPrefix(onChainHex, "0x"))

	out := MatchOutcome{
		CompiledHex: compiledHex,
		OnChainHex:  onChainHex,
		CompiledLen: len(compiledHex) / 2,
		OnChainLen:  len(onChainHex) / 2,
	}

	if onChainHex == "" || onChainHex == "0" {
		out.NotFound = true
		return out, nil
	}

	cb, err := hex.DecodeString(compiledHex)
	if err != nil {
		return out, fmt.Errorf("decode compiled hex: %w", err)
	}
	ob, err := hex.DecodeString(onChainHex)
	if err != nil {
		return out, fmt.Errorf("decode on-chain hex: %w", err)
	}

	cbStripped, cbHasTrailer := stripCBORTrailer(cb)
	obStripped, obHasTrailer := stripCBORTrailer(ob)
	if cbHasTrailer {
		cb = cbStripped
		if obHasTrailer {
			ob = obStripped
		}
	}

	immutablesCount := 0
	for _, ranges := range immRefs {
		immutablesCount += len(ranges)
	}
	out.ImmutablesCount = immutablesCount

	// Mask immutable ranges on BOTH sides. Bounds-checked so a malformed
	// immutableReferences map can't OOB.
	for _, ranges := range immRefs {
		for _, r := range ranges {
			if r.Start < 0 || r.Length < 0 {
				continue
			}
			endA := r.Start + r.Length
			if endA > len(cb) {
				endA = len(cb)
			}
			endB := r.Start + r.Length
			if endB > len(ob) {
				endB = len(ob)
			}
			for i := r.Start; i < endA; i++ {
				cb[i] = 0
			}
			for i := r.Start; i < endB; i++ {
				ob[i] = 0
			}
		}
	}

	if len(cb) != len(ob) {
		// Length mismatch is a hard fail; report the first divergent
		// byte for diagnostics.
		min := len(cb)
		if len(ob) < min {
			min = len(ob)
		}
		out.DiffByteOffset = -1
		for i := 0; i < min; i++ {
			if cb[i] != ob[i] {
				out.DiffByteOffset = i
				break
			}
		}
		return out, nil
	}

	if bytes.Equal(cb, ob) {
		out.Matched = true
		return out, nil
	}

	// Same length but bytes differ, surface the first diff offset.
	for i := range cb {
		if cb[i] != ob[i] {
			out.DiffByteOffset = i
			return out, nil
		}
	}
	return out, errors.New("byte slices unequal but no diff found")
}

// stripCBORTrailer removes a valid Solidity/Hyperion CBOR metadata trailer
// from the end of deployed bytecode. The last 2 bytes hold a big-endian uint16
// byte length of the preceding definite-length CBOR map.
//
// Unlike raw length slicing, this parser validates the CBOR map structure and
// restricts keys and value shapes to the fields emitted by Hyperion/Solidity
// (ipfs, bzzr0, bzzr1, hypc, solc, experimental). Arbitrary trailing bytes
// (for example hidden immutable-args payloads ending in two length-like bytes)
// fail validation and are left intact so Match rejects them.
const maxCBORTrailerLen = 256

func stripCBORTrailer(b []byte) ([]byte, bool) {
	if len(b) < 4 {
		return b, false
	}
	cborLen := int(b[len(b)-2])<<8 | int(b[len(b)-1])
	if cborLen < 2 || cborLen+2 >= len(b) || cborLen > maxCBORTrailerLen {
		return b, false
	}
	trailer := b[len(b)-2-cborLen : len(b)-2]
	if !isValidCompilerMetadataCBOR(trailer) {
		return b, false
	}
	return b[:len(b)-cborLen-2], true
}

// isValidCompilerMetadataCBOR strictly validates a definite-length RFC 8949
// CBOR map containing only known Hyperion/Solidity compiler metadata keys and
// expected value types, consuming data with zero trailing bytes.
func isValidCompilerMetadataCBOR(data []byte) bool {
	if len(data) == 0 {
		return false
	}
	major, count, pos, ok := readCBORHead(data, 0)
	if !ok || major != 5 || count == 0 || count > 8 {
		return false
	}
	seenKeys := make(map[string]struct{}, count)
	for i := uint64(0); i < count; i++ {
		keyMajor, keyLen, nextPos, ok := readCBORHead(data, pos)
		if !ok || keyMajor != 3 || keyLen == 0 || keyLen > 32 || uint64(len(data)-nextPos) < keyLen {
			return false
		}
		key := string(data[nextPos : nextPos+int(keyLen)])
		pos = nextPos + int(keyLen)
		if _, dup := seenKeys[key]; dup {
			return false
		}
		seenKeys[key] = struct{}{}

		valMajor, valArg, valPos, ok := readCBORHead(data, pos)
		if !ok {
			return false
		}
		switch key {
		case "ipfs":
			// Standard SHA-256 multihash (0x12 0x20 + 32-byte digest).
			if valMajor != 2 || valArg != 34 || uint64(len(data)-valPos) < valArg {
				return false
			}
			val := data[valPos : valPos+int(valArg)]
			if val[0] != 0x12 || val[1] != 0x20 {
				return false
			}
			pos = valPos + int(valArg)
		case "bzzr0", "bzzr1":
			if valMajor != 2 || valArg != 32 || uint64(len(data)-valPos) < valArg {
				return false
			}
			pos = valPos + int(valArg)
		case "hypc", "solc":
			switch valMajor {
			case 2:
				// Compact 3-byte release version [major, minor, patch].
				if valArg != 3 || uint64(len(data)-valPos) < valArg {
					return false
				}
				pos = valPos + int(valArg)
			case 3:
				// Prerelease / build version string.
				if valArg == 0 || valArg > 64 || uint64(len(data)-valPos) < valArg {
					return false
				}
				val := data[valPos : valPos+int(valArg)]
				for _, ch := range val {
					if ch < 0x20 || ch > 0x7e {
						return false
					}
				}
				pos = valPos + int(valArg)
			default:
				return false
			}
		case "experimental":
			// Major type 7, simple value 20 (false) or 21 (true).
			if valMajor != 7 || (valArg != 20 && valArg != 21) {
				return false
			}
			pos = valPos
		default:
			return false
		}
	}
	return pos == len(data)
}

func readCBORHead(data []byte, pos int) (major byte, arg uint64, nextPos int, ok bool) {
	if pos >= len(data) {
		return 0, 0, 0, false
	}
	initial := data[pos]
	major = initial >> 5
	addInfo := initial & 0x1f
	pos++
	switch {
	case addInfo < 24:
		return major, uint64(addInfo), pos, true
	case addInfo == 24:
		if pos+1 > len(data) {
			return 0, 0, 0, false
		}
		return major, uint64(data[pos]), pos + 1, true
	case addInfo == 25:
		if pos+2 > len(data) {
			return 0, 0, 0, false
		}
		v := uint64(data[pos])<<8 | uint64(data[pos+1])
		return major, v, pos + 2, true
	default:
		// Indefinite lengths (31) and >16-bit lengths are never used by compiler metadata.
		return 0, 0, 0, false
	}
}
