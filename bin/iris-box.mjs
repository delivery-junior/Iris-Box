#!/usr/bin/env node
// iris-box — 진입점. 명령 로직은 lib/cli.mjs, 실제 실행 환경은 lib/system.mjs.
import { fileURLToPath } from 'node:url';
import { main } from '../lib/cli.mjs';
import { createSystem } from '../lib/system.mjs';

process.exitCode = await main(process.argv.slice(2), createSystem(process, fileURLToPath(new URL('..', import.meta.url))));
