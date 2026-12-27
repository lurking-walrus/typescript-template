package clikit_test

import (
	"go/parser"
	"go/token"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

// The kit must stay shareable: it imports only the standard library and
// itself, never the app around it (ADR-0032).
func TestImportsNothingAppSpecific(t *testing.T) {
	module, self := ownImportPath(t)
	fset := token.NewFileSet()
	checked := 0
	err := filepath.WalkDir(".", func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || !strings.HasSuffix(p, ".go") {
			return err
		}
		f, err := parser.ParseFile(fset, p, nil, parser.ImportsOnly)
		if err != nil {
			return err
		}
		checked++
		for _, spec := range f.Imports {
			imp, err := strconv.Unquote(spec.Path.Value)
			if err != nil {
				return err
			}
			if imp == self || strings.HasPrefix(imp, self+"/") {
				continue
			}
			// Standard library paths have no dot in their first element.
			first, _, _ := strings.Cut(imp, "/")
			if imp == module || strings.HasPrefix(imp, module+"/") || strings.Contains(first, ".") {
				t.Errorf("%s imports %q: the kit may import only the standard library and itself", p, imp)
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if checked < 2 {
		t.Fatalf("only %d Go files checked", checked)
	}
}

// ownImportPath returns the enclosing module's path and this package's.
func ownImportPath(t *testing.T) (module, self string) {
	dir, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	rel := ""
	for {
		b, err := os.ReadFile(filepath.Join(dir, "go.mod"))
		if err == nil {
			for _, line := range strings.Split(string(b), "\n") {
				if m, ok := strings.CutPrefix(line, "module "); ok {
					module = strings.TrimSpace(m)
					return module, path.Join(module, rel)
				}
			}
			t.Fatal("go.mod has no module line")
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			t.Fatal("no go.mod found")
		}
		rel = path.Join(filepath.Base(dir), rel)
		dir = parent
	}
}
