"""Make bzip2 test cases and say what the reference decoder does with each.

usage: bzcases.py OUTPUT.json SEED COUNT
Each case is {"stream": hex, "expected": hex or null}. null means bz2 refuses it.
"""
import bz2
import json
import random
import sys


def reference(data):
    out = []
    if not data:
        return None
    while data:
        d = bz2.BZ2Decompressor()
        try:
            out.append(d.decompress(data))
        except (OSError, ValueError, EOFError):
            return None
        if not d.eof:
            return None
        data = d.unused_data
    return b"".join(out).hex()


def text(rng, n):
    words = ["alpha", "beta", "gamma", "delta", "bzip2", "block", "sort", "run", "the", "of", "\n"]
    out = bytearray()
    while len(out) < n:
        out += rng.choice(words).encode() + b" "
    return bytes(out[:n])


def sample(rng):
    kind = rng.randrange(7)
    n = rng.choice([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 50, 255, 256, 259, 260, 1000, 5000, 30000])
    if kind == 0:
        return bytes(rng.randrange(256) for _ in range(n))
    if kind == 1:
        return bytes([rng.randrange(256)]) * n
    if kind == 2:
        return text(rng, n)
    if kind == 3:
        return bytes(rng.choice(b"ab") for _ in range(n))
    if kind == 4:  # runs of random lengths, around the four-byte boundary of the first stage
        out = bytearray()
        while len(out) < n:
            out += bytes([rng.randrange(3)]) * rng.choice([1, 2, 3, 4, 5, 6, 255, 258, 259, 260, 300])
        return bytes(out[:n])
    if kind == 5:
        return bytes(rng.randrange(256) for _ in range(n // 8 + 1)) * 8
    return bytes(range(256)) * (n // 256 + 1)


def mutate(rng, stream):
    data = bytearray(stream)
    kind = rng.randrange(5)
    if kind == 0 and data:
        data[rng.randrange(len(data))] ^= 1 << rng.randrange(8)
    elif kind == 1 and data:
        del data[rng.randrange(len(data)):]
    elif kind == 2 and data:
        data[rng.randrange(len(data))] = rng.randrange(256)
    elif kind == 3:
        data += bytes(rng.randrange(256) for _ in range(rng.randrange(1, 6)))
    else:
        at = rng.randrange(len(data) + 1)
        data[at:at] = bytes(rng.randrange(256) for _ in range(rng.randrange(1, 4)))
    return bytes(data)


def main():
    path, seed, count = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
    rng = random.Random(seed)
    cases = []
    for i in range(count):
        data = sample(rng)
        stream = bz2.compress(data, rng.randrange(1, 10))
        if i % 11 == 0:
            stream += bz2.compress(sample(rng), rng.randrange(1, 10))  # two streams in a row
        if i % 2:
            for _ in range(rng.randrange(1, 4)):
                stream = mutate(rng, stream)
        cases.append({"stream": stream.hex(), "expected": reference(stream)})
    # Several blocks: level 1 blocks hold 100,000 bytes.
    big = text(rng, 250000) + bytes(rng.randrange(256) for _ in range(120000)) + b"\x00" * 150000
    cases.append({"stream": bz2.compress(big, 1).hex(), "expected": big.hex()})
    json.dump(cases, open(path, "w"))


main()
