// The release tool: builds, signs and publishes player releases and their trust files
// (docs/linux-player-update-design.md, section 11, piece 4). `npm run player-release` lists the
// commands; cli.ts runs them.
import { run } from './cli.ts';

process.exitCode = await run(process.argv.slice(2), process.env);
