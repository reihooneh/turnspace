# Turnspace: the Zig core is tested natively and built as WebAssembly for the site.
# ZIG can be a zig binary or "python3 -m ziglang" (the pinned PyPI package used in CI).
ZIG   ?= python3 -m ziglang
CORE  := core/geom.zig core/world.zig core/graph.zig core/mcr.zig core/route.zig core/engine.zig core/wasm.zig

.PHONY: wasm test-core lint clean

wasm: site/assets/turnspace.wasm

site/assets/turnspace.wasm: $(CORE)
	@mkdir -p site/assets build
	$(ZIG) build-exe core/wasm.zig -target wasm32-freestanding -O ReleaseSmall -fno-entry -rdynamic \
	  --stack 1048576 --max-memory=268435456 -femit-bin=$@ --cache-dir build/zig-cache
	@rm -f site/assets/turnspace.wasm.o

test-core:
	$(ZIG) test -O ReleaseSafe core/tests.zig --cache-dir build/zig-cache

lint:
	$(ZIG) fmt --check core

clean:
	rm -rf build
