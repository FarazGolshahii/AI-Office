# desktop-client

The AI Office desktop client: a Tauri v2 shell (`src-tauri/`) around a SolidJS front end (`src/`), with the PixiJS v8 office floor on its Office screen.

- `src/design/`: tokens (`tokens.css`), self-hosted fonts, the generated icon registry (`icons.ts`, from `cargo xtask extract-icons`), the status model (`status.ts`) and icon components.
- `src/office-canvas/`: the office floor. [ARCHITECTURE.md](../../ARCHITECTURE.md#the-office-floor-srcoffice-canvas) has a map of it.
- `src/screens/dev/`: pages of development builds, among them the design gallery (`/#/__ds`) and the floor on its own, with invented offices (`/#/__ds/floor`).

Run `pnpm dev` for the browser at http://localhost:1420, or `pnpm tauri dev` for the desktop window. Run `pnpm test` for unit tests (Vitest + jsdom) and `pnpm test:ui --project ds` for browser tests (Playwright). `pnpm test:tc-ui-01` and `pnpm test:tc-ui-02` measure the code view and the floor under load.
