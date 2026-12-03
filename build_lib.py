"""Shared build library helpers decoupled from QA/gate scripts.

Exposes:
- build_static_embeddings: deterministic Int8 Random Indexing embeddings
- entry_status: per-entry verified-claims status map from facts.json
"""
import base64
import hashlib
import math
import struct
from pathlib import Path

ROOT = Path(__file__).parent


def build_static_embeddings(entries, commands=None, ground=None, dim=32, tokenize=None):
    """Build deterministic Int8 static token embeddings via Random Indexing (stdlib only)."""
    if tokenize is None:
        from qa import tokens as tokenize  # lazy fallback to shared tokenizer
    docs = []
    for e in entries:
        docs.append((e["id"], e.get("question", "") + " " + " ".join(e.get("keywords", []))))
    for c in (commands or []):
        docs.append(("cmd/" + c["id"], c.get("q", "") + " " + " ".join(c.get("keywords", []))))
    for g in (ground or []):
        docs.append((g["id"], g.get("question", "") + " " + " ".join(g.get("keywords", []))))
    doc_toks = []
    df = {}
    for did, txt in docs:
        ts = list(dict.fromkeys(tokenize(txt)))
        doc_toks.append((did, ts))
        for t in ts:
            df[t] = df.get(t, 0) + 1
    n_docs = max(1, len(docs))
    max_df = int(n_docs * 0.35)
    vocab = sorted(t for t, c in df.items() if 2 <= c <= max_df)
    accum = {t: [0.0] * dim for t in vocab}
    for did, ts in doc_toks:
        h = hashlib.blake2b(did.encode("utf-8"), digest_size=8).digest()
        w = 1.0 / math.sqrt(max(1, len(ts)))
        coords = [(h[i * 2] % dim, 1.0 if (h[i * 2 + 1] & 1) == 0 else -1.0) for i in range(4)]
        for t in ts:
            vec = accum.get(t)
            if vec is not None:
                for c_idx, sgn in coords:
                    vec[c_idx] += sgn * w
    flat = []
    for t in vocab:
        vec = accum[t]
        h = hashlib.blake2b(t.encode("utf-8"), digest_size=4).digest()
        for i in range(2):
            vec[h[i * 2] % dim] += 0.25 * (1.0 if (h[i * 2 + 1] & 1) == 0 else -1.0)
        vnorm = math.sqrt(sum(x * x for x in vec)) or 1.0
        for x in vec:
            flat.append(max(-127, min(127, int(round((x / vnorm) * 127.0)))))
    raw = struct.pack(f"{len(flat)}b", *flat) if flat else b""
    return {"d": dim, "keys": vocab, "vecs": base64.b64encode(raw).decode("ascii")}


def entry_status(facts=None):
    """id -> 'ok' when the entry states claims and every one of them is ok."""
    import factcheck
    return factcheck.entry_status(facts)
