// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {Arrays} from "@openzeppelin/contracts/utils/Arrays.sol";
import {Bytes} from "@openzeppelin/contracts/utils/Bytes.sol";
import {RLP} from "@openzeppelin/contracts/utils/RLP.sol";

/// @dev Differential tests for the OpenZeppelin patch (patches/@openzeppelin__contracts@5.7.0.patch): every patched
/// copy must give exactly what a byte-by-byte copy gives, including when source and destination overlap in either
/// direction, and must never touch a byte outside the destination.
contract MemMoveTest is Test {
    function _buf(uint256 seed, uint256 len) internal pure returns (bytes memory b) {
        b = new bytes(len);
        for (uint256 i; i < len; ++i) {
            b[i] = bytes1(uint8(uint256(keccak256(abi.encode(seed, i)))));
        }
    }

    function _naiveSlice(bytes memory b, uint256 start, uint256 end) internal pure returns (bytes memory r) {
        if (end > b.length) end = b.length;
        if (start > end) start = end;
        r = new bytes(end - start);
        for (uint256 i; i < r.length; ++i) {
            r[i] = b[start + i];
        }
    }

    function _naiveReplace(bytes memory b, uint256 pos, bytes memory rep, uint256 offset, uint256 length)
        internal
        pure
        returns (bytes memory r)
    {
        r = _naiveSlice(b, 0, b.length);
        bytes memory src = _naiveSlice(rep, 0, rep.length); // snapshot: the copy reads what was there before
        if (pos > r.length) pos = r.length;
        if (offset > src.length) offset = src.length;
        uint256 most = src.length - offset;
        if (length > most) length = most;
        if (length > r.length - pos) length = r.length - pos;
        for (uint256 i; i < length; ++i) {
            r[pos + i] = src[offset + i];
        }
    }

    function testFuzz_slice(uint256 seed, uint8 len, uint8 start, uint8 end) public pure {
        bytes memory b = _buf(seed, len);
        assertEq(Bytes.slice(b, start, end), _naiveSlice(b, start, end));
    }

    function testFuzz_splice_inPlace(uint256 seed, uint8 len, uint8 start, uint8 end) public pure {
        bytes memory b = _buf(seed, len);
        bytes memory expected = _naiveSlice(b, start, end);
        assertEq(Bytes.splice(b, start, end), expected);
    }

    function testFuzz_replace(uint256 seed, uint8 len, uint8 repLen, uint8 pos, uint8 offset, uint8 length)
        public
        pure
    {
        bytes memory b = _buf(seed, len);
        bytes memory rep = _buf(seed ^ 1, repLen);
        bytes memory expected = _naiveReplace(b, pos, rep, offset, length);
        assertEq(Bytes.replace(b, pos, rep, offset, length), expected);
    }

    /// @dev Source and destination in the same buffer: forward and backward overlaps of every size.
    function testFuzz_replace_overlapping(uint256 seed, uint8 len, uint8 pos, uint8 offset, uint8 length) public pure {
        bytes memory b = _buf(seed, len);
        bytes memory expected = _naiveReplace(b, pos, b, offset, length);
        assertEq(Bytes.replace(b, pos, b, offset, length), expected);
    }

    function test_replace_overlapping_allSmallShapes() public pure {
        for (uint256 len = 1; len <= 70; len += 3) {
            for (uint256 pos; pos < len; pos += 5) {
                for (uint256 offset; offset < len; offset += 7) {
                    bytes memory b = _buf(len * 1000 + pos * 10 + offset, len);
                    bytes memory expected = _naiveReplace(b, pos, b, offset, len);
                    assertEq(Bytes.replace(b, pos, b, offset, len), expected);
                }
            }
        }
    }

    function testFuzz_concat(uint256 seed, uint8 a, uint8 b, uint8 c) public pure {
        bytes[] memory parts = new bytes[](3);
        parts[0] = _buf(seed, a);
        parts[1] = _buf(seed ^ 1, b);
        parts[2] = _buf(seed ^ 2, c);
        assertEq(Bytes.concat(parts), bytes.concat(parts[0], parts[1], parts[2]));
    }

    function testFuzz_arrays_sliceSpliceReplace(uint256 seed, uint8 len, uint8 start, uint8 end, uint8 pos)
        public
        pure
    {
        uint256[] memory arr = new uint256[](len);
        for (uint256 i; i < len; ++i) {
            arr[i] = uint256(keccak256(abi.encode(seed, i)));
        }
        uint256 e = end > len ? len : end;
        uint256 s = start > e ? e : start;
        uint256[] memory sliced = Arrays.slice(arr, start, end);
        assertEq(sliced.length, e - s);
        for (uint256 i; i < sliced.length; ++i) {
            assertEq(sliced[i], arr[s + i]);
        }

        // overlapping replace within the same array
        uint256[] memory copy = new uint256[](len);
        for (uint256 i; i < len; ++i) {
            copy[i] = arr[i];
        }
        uint256 p = pos > len ? len : pos;
        uint256 n = len - s;
        if (n > len - p) n = len - p;
        uint256[] memory replaced = Arrays.replace(arr, pos, arr, s, len);
        for (uint256 i; i < len; ++i) {
            uint256 want = (i >= p && i < p + n) ? copy[s + i - p] : copy[i];
            assertEq(replaced[i], want);
        }

        uint256[] memory spliced = Arrays.splice(copy, start, end);
        assertEq(spliced.length, sliced.length);
        for (uint256 i; i < spliced.length; ++i) {
            assertEq(spliced[i], sliced[i]);
        }
    }

    function testFuzz_rlp_bytes(uint256 seed, uint8 len) public pure {
        bytes memory b = _buf(seed, len);
        bytes memory expected;
        if (len == 1 && uint8(b[0]) < 0x80) expected = b;
        else if (len <= 55) expected = bytes.concat(bytes1(uint8(0x80 + len)), b);
        else expected = bytes.concat(bytes1(0xb8), bytes1(len), b);
        assertEq(RLP.encode(b), expected);
    }
}
