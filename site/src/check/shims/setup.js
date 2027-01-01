// Va importato per primo: prepara i nomi globali di Node che lo scanner si aspetta.
import { Buffer } from './buffer.js';

globalThis.Buffer ??= Buffer;
globalThis.process ??= { env: {}, platform: 'browser', pid: 0 };
