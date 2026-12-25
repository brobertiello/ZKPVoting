// Entry point for app/static/vendor/poseidon.min.js. Only the two arities the
// protocol uses are bundled, since each one carries its own constant tables.
import { poseidon1 } from "poseidon-lite/poseidon1";
import { poseidon2 } from "poseidon-lite/poseidon2";

globalThis.poseidon1 = poseidon1;
globalThis.poseidon2 = poseidon2;
