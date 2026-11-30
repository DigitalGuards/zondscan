package verification

import (
	"bytes"
	"encoding/hex"
	"strings"
	"testing"
)

func buildValidHyperionMetadataTrailer(ipfsDigestByte byte, versionBytes [3]byte) []byte {
	// CBOR map(2):
	//   "ipfs" -> bstr(34: 0x12 0x20 + 32 bytes)
	//   "hypc" -> bstr(3: versionBytes)
	var buf bytes.Buffer
	buf.WriteByte(0xa2) // map of 2 pairs
	buf.WriteByte(0x64) // text(4)
	buf.WriteString("ipfs")
	buf.Write([]byte{0x58, 0x22}) // bstr(34)
	buf.Write([]byte{0x12, 0x20})
	buf.Write(bytes.Repeat([]byte{ipfsDigestByte}, 32))
	buf.WriteByte(0x64) // text(4)
	buf.WriteString("hypc")
	buf.WriteByte(0x43) // bstr(3)
	buf.Write(versionBytes[:])

	cborLen := buf.Len()
	buf.WriteByte(byte(cborLen >> 8))
	buf.WriteByte(byte(cborLen & 0xff))
	return buf.Bytes()
}

func TestMatchStripsValidCompilerCBORMetadata(t *testing.T) {
	body := []byte{0x60, 0x80, 0x60, 0x40, 0x52, 0x00, 0xfe}
	compiled := append(append([]byte{}, body...), buildValidHyperionMetadataTrailer(0xaa, [3]byte{0, 2, 1})...)
	onChain := append(append([]byte{}, body...), buildValidHyperionMetadataTrailer(0xbb, [3]byte{0, 2, 1})...)

	res, err := Match(hex.EncodeToString(compiled), hex.EncodeToString(onChain), nil)
	if err != nil {
		t.Fatalf("Match returned error: %v", err)
	}
	if !res.Matched {
		t.Fatalf("expected valid compiler CBOR metadata trailers to match, got diff@%d", res.DiffByteOffset)
	}
}

func TestMatchRejectsArbitraryTailDisguisedWithUint16Length(t *testing.T) {
	body := []byte{0x60, 0x80, 0x60, 0x40, 0x52, 0x00, 0xfe}
	compiled := append(append([]byte{}, body...), buildValidHyperionMetadataTrailer(0xaa, [3]byte{0, 2, 1})...)

	// Attacker appends arbitrary hidden payload + 2-byte big-endian length.
	hiddenPayload := bytes.Repeat([]byte{0xde, 0xad, 0xbe, 0xef}, 16)
	onChain := append([]byte{}, body...)
	onChain = append(onChain, hiddenPayload...)
	onChain = append(onChain, byte(len(hiddenPayload)>>8), byte(len(hiddenPayload)&0xff))

	res, err := Match(hex.EncodeToString(compiled), hex.EncodeToString(onChain), nil)
	if err != nil {
		t.Fatalf("Match returned error: %v", err)
	}
	if res.Matched {
		t.Fatal("Match accepted arbitrary trailing bytes ending in a uint16 length")
	}
}

func TestMatchRejectsUnknownCBORMetadataKey(t *testing.T) {
	body := []byte{0x60, 0x80, 0x60, 0x40, 0x52, 0x00, 0xfe}
	compiled := append(append([]byte{}, body...), buildValidHyperionMetadataTrailer(0xaa, [3]byte{0, 2, 1})...)

	// Valid CBOR map, but uses an unknown key ("evil") carrying arbitrary bytes.
	var cbor bytes.Buffer
	cbor.WriteByte(0xa1) // map(1)
	cbor.WriteByte(0x64) // text(4)
	cbor.WriteString("evil")
	cbor.WriteByte(0x44) // bstr(4)
	cbor.Write([]byte{0xca, 0xfe, 0xba, 0xbe})
	onChain := append([]byte{}, body...)
	onChain = append(onChain, cbor.Bytes()...)
	onChain = append(onChain, byte(cbor.Len()>>8), byte(cbor.Len()&0xff))

	res, err := Match(hex.EncodeToString(compiled), hex.EncodeToString(onChain), nil)
	if err != nil {
		t.Fatalf("Match returned error: %v", err)
	}
	if res.Matched {
		t.Fatal("Match stripped a CBOR map containing an unallowlisted key")
	}
}

func TestMatchDoesNotStripOnChainTrailerWhenCompiledHasNone(t *testing.T) {
	body := []byte{0x60, 0x80, 0x60, 0x40, 0x52, 0x00, 0xfe}
	onChain := append(append([]byte{}, body...), buildValidHyperionMetadataTrailer(0xbb, [3]byte{0, 2, 1})...)

	res, err := Match(hex.EncodeToString(body), hex.EncodeToString(onChain), nil)
	if err != nil {
		t.Fatalf("Match returned error: %v", err)
	}
	if res.Matched {
		t.Fatal("Match stripped an on-chain trailer when compiled bytecode had no metadata trailer")
	}
}

func TestCanonicalizeVerifyRequestMetadataBounds(t *testing.T) {
	base := VerifyRequest{
		ContractName: "Token",
		SourceCode:   "contract Token {}",
	}

	req := base
	req.ConstructorArguments = "0xAABBCCDD"
	req.License = "MIT"
	req.EvmVersion = "shanghai"
	canon, err := CanonicalizeVerifyRequest(req)
	if err != nil {
		t.Fatalf("valid metadata rejected: %v", err)
	}
	if canon.ConstructorArguments != "aabbccdd" {
		t.Fatalf("ConstructorArguments = %q, want aabbccdd", canon.ConstructorArguments)
	}

	oddArgs := base
	oddArgs.ConstructorArguments = "0xabc"
	if _, err := CanonicalizeVerifyRequest(oddArgs); err == nil {
		t.Fatal("expected odd-length constructorArguments to fail")
	}

	badLicense := base
	badLicense.License = "MIT\nInjected"
	if _, err := CanonicalizeVerifyRequest(badLicense); err == nil {
		t.Fatal("expected control character in license to fail")
	}

	badEvm := base
	badEvm.EvmVersion = strings.Repeat("a", maxEvmVersionBytes+1)
	if _, err := CanonicalizeVerifyRequest(badEvm); err == nil {
		t.Fatal("expected oversized evmVersion to fail")
	}

	badLib := base
	badLib.Libraries = map[string]string{"Math": "not-a-qrl-address"}
	if _, err := CanonicalizeVerifyRequest(badLib); err == nil {
		t.Fatal("expected invalid library address to fail")
	}
}
