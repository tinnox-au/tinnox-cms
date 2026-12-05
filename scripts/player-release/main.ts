// The release tool: builds, signs and publishes player releases and their trust files
// (docs/linux-player-update-design.md, sections 2 and 3). `npm run player-release` lists the
// commands; cli.ts runs them.
import { run } from './cli.ts';

process.exitCode = await run(process.argv.slice(2), process.env);
