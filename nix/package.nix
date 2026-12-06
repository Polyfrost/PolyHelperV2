{
    # nixpkgs dependencies
    lib,
    stdenv,
    nodejs_24,
    nodejs-slim_24,
    pnpm_11,
    fetchPnpmDeps,
    pnpmConfigHook,
    python3,
    makeWrapper,

    # overridables
    gitCommit ? "unknown",
    gitDirty ? true,
    originalSrc ? ./..,
}:
let
    packageJson = builtins.fromJSON (builtins.readFile ../package.json);

    src = lib.sources.cleanSourceWith {
        name = "polyhelper-src";
        src = lib.sources.cleanSourceWith {
            src = originalSrc;
            filter =
                name: type:
                let
                    baseName = baseNameOf (toString name);
                in
                # Local state and build output, see .gitignore
                !(builtins.elem baseName [ "node_modules" "build" "data" "testData" "config.json" "config.test.json" "nix" "flake.nix" "flake.lock" ]);
        };
        filter = lib.sources.cleanSourceFilter;
    };
in
stdenv.mkDerivation (finalAttrs: {
    pname = "polyhelper";
    inherit (packageJson) version;

    inherit src;

    pnpmDeps = fetchPnpmDeps {
        inherit (finalAttrs) pname version src;
        pnpm = pnpm_11;
        fetcherVersion = 5;
        hash = "sha256-aASy/MDmTVKEit9WzGr9pfUt1zy+Y38TDa8fHlj/czI=";
    };

    nativeBuildInputs = [
        nodejs_24
        pnpm_11
        pnpmConfigHook
        # better-sqlite3 compiles its native addon with node-gyp
        python3
        makeWrapper
    ];

    buildPhase = ''
        runHook preBuild

        # pnpmConfigHook installs with --ignore-scripts. better-sqlite3 needs its install script to
        # build the native addon, which falls back to node-gyp as prebuilt binaries can't be fetched.
        export npm_config_nodedir=${nodejs_24}
        pnpm rebuild better-sqlite3

        # Type check, like upstream's Docker image does before starting
        pnpm build

        runHook postBuild
    '';

    installPhase = ''
        runHook preInstall

        share="$out"/share/polyhelper
        mkdir -p "$share"
        cp -r index.ts package.json config.example.json src skills node_modules "$share"/

        # The bot reads src/ (commands, migrations, ...) and config.example.json relative to its working
        # directory, which also holds its writable config.json and data/. So link the code into whichever
        # directory it is started from, then start it from the store.
        makeWrapper ${lib.getExe nodejs-slim_24} "$out"/bin/polyhelper \
            --run 'ln -sfn '"$share"'/src src' \
            --run 'ln -sfn '"$share"'/config.example.json config.example.json' \
            --set NODE_ENV production \
            --set GIT_COMMIT ${lib.escapeShellArg gitCommit} \
            --set GIT_DIRTY ${lib.boolToString gitDirty} \
            --prefix PATH : ${lib.makeBinPath [ python3 ]} \
            --add-flags "$share"/node_modules/tsx/dist/cli.mjs \
            --add-flags "$share"/index.ts

        runHook postInstall
    '';

    meta = {
        mainProgram = "polyhelper";
        description = "Discord bot designed to help out the Polyfrost community";
        homepage = "https://github.com/Polyfrost/PolyHelperv2";
        platforms = lib.platforms.linux ++ lib.platforms.darwin;
    };
})
