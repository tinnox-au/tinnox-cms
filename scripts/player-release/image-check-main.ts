// The entry of the image check (image-check.ts), the file `image-check` of the release tool
// bundles for the image's Node.
import process from 'node:process';
import { main } from './image-check.ts';

process.exitCode = await main(process.argv.slice(2));
