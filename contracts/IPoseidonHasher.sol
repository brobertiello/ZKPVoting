// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

// Imported so that Hardhat compiles the library and produces its bytecode.
import {PoseidonT3} from "poseidon-solidity/PoseidonT3.sol";

/// @notice Poseidon hash of two field elements.
/// @dev Matches the public function of the PoseidonT3 library. A deployed library
///      accepts ordinary calls to its pure functions, so Election can be given the
///      library's address at construction instead of being linked against it.
interface IPoseidonHasher {
    function hash(uint256[2] memory inputs) external pure returns (uint256);
}
