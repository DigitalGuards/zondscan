package metadata

import (
	"strings"
	"testing"
)

func TestJoinGatewayBlocksPathTraversalAndInjection(t *testing.T) {
	const gw = "https://ipfs.example/api/ipfs/"
	const validCID = "QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG"

	if got, err := joinGateway(gw, validCID+"/metadata/1.json"); err != nil || got != gw+validCID+"/metadata/1.json" {
		t.Fatalf("valid IPFS path failed: got=%q err=%v", got, err)
	}

	badPaths := []string{
		validCID + "/../../admin",
		validCID + "/./secret",
		validCID + "/%2e%2e/secret",
		validCID + "/sub/%2e%2e/secret",
		validCID + "\\..\\admin",
		validCID + "?token=leak",
		validCID + "#fragment",
		validCID + "//double",
		validCID + "/bad\x00null",
	}
	for _, p := range badPaths {
		if got, err := joinGateway(gw, p); err == nil {
			t.Errorf("joinGateway(%q) succeeded with %q, want error", p, got)
		}
	}
}

func TestParseMetadataJSONBoundsAndSanitizesFields(t *testing.T) {
	huge := strings.Repeat("A", maxMetadataDescriptionBytes*2)
	raw := []byte(`{
		"name": "Bad\u0000Name\nLine2` + strings.Repeat("x", 500) + `",
		"description": "Line1\nLine2\u0007` + huge + `",
		"image": "https://cdn.example/img.png\u0000",
		"external_url": "https://example.com/item",
		"attributes": [
			{"trait_type": "Tier\u0000` + strings.Repeat("k", 200) + `", "value": "` + strings.Repeat("v", 800) + `"}
		]
	}`)

	doc, err := parseTokenMetadataJSON(raw)
	if err != nil {
		t.Fatalf("parseTokenMetadataJSON: %v", err)
	}
	if len(doc.Name) > maxMetadataNameBytes {
		t.Fatalf("Name length = %d, want <= %d", len(doc.Name), maxMetadataNameBytes)
	}
	if strings.ContainsAny(doc.Name, "\x00\n") {
		t.Fatalf("Name retained control characters: %q", doc.Name)
	}
	if len(doc.Description) > maxMetadataDescriptionBytes {
		t.Fatalf("Description length = %d, want <= %d", len(doc.Description), maxMetadataDescriptionBytes)
	}
	if strings.ContainsRune(doc.Description, '\x07') || !strings.ContainsRune(doc.Description, '\n') {
		t.Fatalf("Description control filtering unexpected: %q", doc.Description[:30])
	}
	if strings.ContainsRune(doc.Image, '\x00') {
		t.Fatalf("Image retained NUL byte: %q", doc.Image)
	}
	if len(doc.Attributes) != 1 || len(doc.Attributes[0].TraitType) > maxAttrKeyBytes || len(doc.Attributes[0].Value) > maxAttrValueBytes {
		t.Fatalf("Attribute bounds failed: %+v", doc.Attributes)
	}
}
