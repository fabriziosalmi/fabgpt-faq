#!/usr/bin/env python3
"""QA harness for the FabGPT-FAQ matcher.

Mirrors the scoring logic of app.js exactly, so hundreds of entries can be
validated without a browser:

    python3 qa.py            # run tests.json, report failures + keyword collisions
    python3 qa.py "query"    # explain: score breakdown for one query

Keep tests.json growing: at least one query per entry.
"""
import base64
import hashlib
import json
import math
import struct
import sys
import unicodedata
import re
from collections import defaultdict
from functools import lru_cache
from pathlib import Path

ROOT = __file__.rsplit("/", 1)[0]

_RE_NONALNUM = re.compile(r"[^a-z0-9\s-]")
_RE_SP = re.compile(r"[-\s]+")

STOPWORDS = set(("il lo la i gli le un uno una di a da in con su per tra fra e o ma se che chi cosa come dove quando quanto "
    "perche non mi ti si ci vi ne del della dei delle dello degli al allo alla ai agli alle sul sullo sulla sui sugli sulle nel nella nei "
    "sono sei e siamo siete ho hai ha abbiamo avete hanno posso puoi puo vorrei voglio sapere dimmi parlami spiegami raccontami esiste esistono "
    "c è ce cos cose cioe questo questa questi queste quello quella mio mia tuo tua suo sua piu meno molto poco anche ancora gia solo cose roba "
    "the a an of to is are was were be been what who how why when where and or me my your tell about does do can could would please").split())


@lru_cache(maxsize=65536)
def norm(s):
    s = s.lower()
    s = "".join(c for c in unicodedata.normalize("NFD", s) if not ("̀" <= c <= "ͯ"))
    s = _RE_NONALNUM.sub(" ", s)
    s = _RE_SP.sub(" ", s)
    return s.strip()


def tokens(s):
    return [t for t in norm(s).split(" ") if len(t) > 1 and t not in STOPWORDS]


# Words that say nothing about the subject (mirrored 1:1 in engine.js FILLERS).
FILLERS = set(("serve servono servire funziona funzionano significa significano usare uso usa protocollo quanta quanti quante on").split())

# Deterministic EN->IT technical token bridge (mirrored 1:1 in app.js).
# Keys are unambiguous English-only tokens (never Italian words); values are
# appended alongside the original token only on user query tokens.
EN_TO_IT = {
    "leaked": "compromessa", "breached": "compromessa", "compromised": "compromessa",
    "expired": "scaduto", "expiry": "scadenza", "renew": "rinnovo", "renewal": "rinnovo",
    "certificate": "certificato", "certificates": "certificati",
    "reduce": "ridurre", "prevent": "evitare", "avoid": "evitare",
    "hallucinations": "allucinazioni", "hallucination": "allucinazioni",
    "projects": "progetti",
    "expose": "esporre", "opening": "aprire",
    "ports": "porte", "services": "servizi", "without": "senza",
    "redact": "redazione", "redaction": "redazione", "pii": "sensibili", "parallel": "parallela",
    "encode": "codifica", "binary": "binari",
    "archive": "archiviare", "archiving": "archiviazione", "logs": "log",
    "encryption": "crittografia", "encrypted": "cifrato",
    "symmetric": "simmetrica", "asymmetric": "asimmetrica",
    "availability": "disponibilita",
    "sovereignty": "sovranita", "sovereign": "sovrano", "european": "europeo",
    "locally": "locale", "private": "privato",
    "signature": "firma", "verify": "verificare", "downloaded": "scaricato", "slow": "lento",
    "installation": "installazione",
    "difference": "differenza", "differences": "differenze",
    "pros": "pro", "cons": "contro", "attack": "attacco",
    "protect": "proteggere",
    "rules": "regole", "inspect": "ispezione", "requests": "richieste",
    "migration": "migrazione", "replace": "migrazione",
    "disk": "disco", "locked": "bloccato", "blocked": "bloccato",
    "strategy": "strategia", "harden": "hardening", "scratch": "base",
}


def _load_lexicon():
    p = Path(__file__).parent / "lexicon.json"
    if not p.exists():
        raise FileNotFoundError(f"Required lexicon file missing: {p}")
    data = json.loads(p.read_text(encoding="utf-8"))
    if not isinstance(data.get("en_to_it"), dict):
        raise ValueError("lexicon.json must define an 'en_to_it' object")
    return data["en_to_it"], data.get("synonyms", {}), frozenset(data.get("common", ()))


_LEX_EN_TO_IT, _LEX_SYNONYMS, _ORDINARY = _load_lexicon()


def expand_en_tokens(toks):
    out = list(toks)
    for t in toks:
        it = _LEX_EN_TO_IT.get(t)
        if it and it not in out:
            out.append(it)
        for syn in _LEX_SYNONYMS.get(t, ()):
            if syn not in out:
                out.append(syn)
    return out


def bigrams(w):
    return [w[i:i + 2] for i in range(len(w) - 1)]


@lru_cache(maxsize=131072)
def dice(a, b):
    if a == b:
        return 1.0
    la, lb = len(a), len(b)
    if la < 2 or lb < 2:
        return 0.0
    B = defaultdict(int)
    for i in range(lb - 1):
        B[b[i:i + 2]] += 1
    hits = 0
    for i in range(la - 1):
        g = a[i:i + 2]
        if B[g] > 0:
            hits += 1
            B[g] -= 1
    return 2 * hits / (la - 1 + lb - 1)


@lru_cache(maxsize=131072)
def damerau1(a, b):
    """True if a and b are within one edit (incl. adjacent transposition)."""
    if a == b:
        return True
    la, lb = len(a), len(b)
    if abs(la - lb) > 1:
        return False
    if la == lb:
        diffs = [k for k in range(la) if a[k] != b[k]]
        if len(diffs) == 1:
            return True
        return (len(diffs) == 2 and diffs[1] == diffs[0] + 1
                and a[diffs[0]] == b[diffs[1]] and a[diffs[1]] == b[diffs[0]])
    if la > lb:
        a, b, la, lb = b, a, lb, la
    i = 0
    while i < la and a[i] == b[i]:
        i += 1
    return a[i:] == b[i + 1:]


def _same_stem(a, b):
    """Two forms of one word: the same stem, and only the ending moves.
    Mirrors sameStem in engine.js."""
    la, lb = len(a), len(b)
    p = 0
    while p < la and p < lb and a[p] == b[p]:
        p += 1
    if p >= 5 and p >= min(la, lb) - 3:
        return True
    return p >= 3 and la == lb and p == la - 1 and a[p] in "aeiou" and b[p] in "aeiou"


def _is_ordinary(t, w):
    """An everyday word (lexicon.json, "common") is never a typo of a different
    word: sport is not snort. Mirrors isOrdinary in engine.js."""
    return t in _ORDINARY and not _same_stem(t, w)


def _is_other_word(t, w):
    """A token the corpus already uses in its questions is a word, not a typo of
    another word (server is not semver). Last-letter inflections still match.
    Mirrors isOtherWord in engine.js."""
    return t in _corpus_idf(str(Path(__file__).parent))[0] and t[:-1] != w[:-1]


@lru_cache(maxsize=131072)
def _pair_score(w, t):
    if _is_ordinary(t, w):
        return 0.0
    sim = dice(t, w)
    best = sim * 0.95 if sim >= 0.7 else 0.0
    # short-word typos that bigram similarity misses (toen -> token);
    # first char must match: bash!=hash are different words, not typos
    if best < 0.8 and abs(len(t) - len(w)) <= 1 and t[0] == w[0] and not _is_other_word(t, w) and damerau1(t, w):
        best = 0.8
    return best


@lru_cache(maxsize=65536)
def _word_best_t(w, input_tokens_t):
    """Best fuzzy match of one keyword word against immutable input_tokens tuple."""
    if w in input_tokens_t:
        return 1.0
    lw = len(w)
    if lw <= 3:
        return 0.0
    best = 0.0
    for t in input_tokens_t:
        lt = len(t)
        if lt > 3 and -3 <= (lt - lw) <= 3:
            s = _pair_score(w, t)
            if s > best:
                best = s
    return best


def word_best(w, input_tokens):
    """Best fuzzy match of one keyword word against the input tokens."""
    return _word_best_t(w, input_tokens if type(input_tokens) is tuple else tuple(input_tokens))


@lru_cache(maxsize=16384)
def _prep_kw(raw):
    kw = norm(raw)
    if not kw:
        return None
    if " " in kw:
        words = tuple(dict.fromkeys(w for w in kw.split(" ") if len(w) > 1 and w not in STOPWORDS))
        return (kw, True, words)
    return (kw, False, ())


@lru_cache(maxsize=4)
def _corpus_idf(root_str):
    """Build-parity IDF table over question/q tokens across faq, commands, and ground."""
    root = Path(root_str)
    df = defaultdict(int)
    docs, total_len = 0, 0
    for fn, key, qk in (("faq.json", "entries", "question"), ("commands.json", "cards", "q"), ("ground.json", None, "question")):
        p = root / fn
        if not p.exists():
            continue
        raw = json.loads(p.read_text(encoding="utf-8"))
        items = raw[key] if key else (raw["entries"] if isinstance(raw, dict) else raw)
        for it in items:
            qtoks = set(tokens(it.get(qk, "")))
            if not qtoks:
                continue
            docs += 1
            total_len += len(qtoks)
            for w in qtoks:
                df[w] += 1
    avgdl = (total_len / docs) if docs else 6.0
    idf = {w: math.log(1.0 + (docs - c + 0.5) / (c + 0.5)) for w, c in df.items()}
    return idf, avgdl


@lru_cache(maxsize=16384)
def _title_tokens(q):
    return tuple(dict.fromkeys(tokens(q)))


def _title_bm25(entry, it, explain=None):
    eid = entry.get("id", "")
    if eid.startswith("st-"):
        return 0.0
    q = entry.get("question") or entry.get("q") or ""
    if not q or not it:
        return 0.0
    qtoks = _title_tokens(q)
    if not qtoks:
        return 0.0
    idf, avgdl = _corpus_idf(str(Path(__file__).parent))
    dl = len(qtoks)
    norm_len = 1.0 - 0.5 + 0.5 * (dl / avgdl)
    it_set = set(it)
    matched = [w for w in qtoks if w in it_set]
    # Require >= 2 title token hits so a single shared word never hijacks fallback or 1-word queries
    if len(matched) < 2:
        return 0.0
    bonus = 0.0
    for w in matched:
        w_idf = idf.get(w, 3.0)
        g = 0.24 * min(1.3, w_idf / 5.0) / norm_len
        bonus += g
        if explain is not None:
            explain.append(f"  +{g:.2f} title-bm25 '{w}'")
    return bonus


# Serving decision constants mirrored from engine.js
SURE_SCORE = 1.1
SERVE_COVERAGE = 0.35


def is_confident(entry, q, entries=None):
    """Mirror of engine.js isConfident(): verify minimum score and token coverage."""
    if not entry:
        return False
    if entry.get("kind") == "guard":
        return True
    q_toks = tokens(q)
    if not q_toks:
        return False
    sc = score_entry(entry, norm(q), q_toks)
    if sc < SURE_SCORE:
        return False
    hay = set(tokens(entry.get("question", "") + " " + " ".join(entry.get("keywords", []))))
    cov = sum(1 for t in q_toks if t in hay) / max(1, len(q_toks))
    return cov >= SERVE_COVERAGE


def respell(q, vocab=None):
    """Mirror of engine.js respell(): split fused words when two known vocab tokens join."""
    if not vocab:
        return None
    parts = norm(q).split()
    changed = False
    out = []
    for w in parts:
        if len(w) >= 6 and w not in vocab:
            split_hit = None
            for i in range(3, len(w) - 2):
                if w[:i] in vocab and w[i:] in vocab:
                    split_hit = (w[:i], w[i:])
                    break
            if split_hit:
                out.extend(split_hit)
                changed = True
                continue
        out.append(w)
    return " ".join(out) if changed else None


def candidates(entry, q, entries, limit=3):
    """Mirror of engine.js candidates(): top close entries when abstaining."""
    q_norm = norm(q)
    q_toks = tokens(q)
    scored = []
    for e in entries:
        if not e.get("slug"):
            continue
        s = score_entry(e, q_norm, q_toks)
        if s > 0:
            scored.append((s, e))
    scored.sort(key=lambda x: x[0], reverse=True)
    return [e for _, e in scored[:limit]]


def build_static_embeddings(entries, commands=None, ground=None, dim=32):
    """Build deterministic Int8 static token embeddings via Random Indexing (stdlib only)."""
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
        ts = list(dict.fromkeys(tokens(txt)))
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


_SEM_CACHE = {}


def _decode_sem(sem):
    dim = int(sem["d"])
    keys = sem["keys"]
    raw = base64.b64decode(sem["vecs"])
    vals = struct.unpack(f"{len(keys) * dim}b", raw) if keys else ()
    vmap = {}
    for i, k in enumerate(keys):
        off = i * dim
        vmap[k] = vals[off:off + dim]
    return dim, vmap


def _get_sem(db, commands=None, ground=None):
    sem = db.get("sem") if isinstance(db, dict) else None
    key = (len(db.get("entries", [])), len(commands or ()), len(ground or ())) if sem is None else id(sem)
    if key not in _SEM_CACHE:
        if sem is None:
            idx_path = Path(__file__).parent / "faq-index.json"
            if idx_path.exists():
                try:
                    idx_sem = json.loads(idx_path.read_text(encoding="utf-8")).get("sem")
                    if idx_sem and idx_sem.get("keys") and idx_sem.get("vecs"):
                        sem = idx_sem
                except OSError:
                    sem = None
        if sem is None:
            sem = build_static_embeddings(db.get("entries", []), commands, ground)
        _SEM_CACHE[key] = _decode_sem(sem)
    return _SEM_CACHE[key]


def _embed_tokens(toks, dim, vmap):
    s = [0] * dim
    hits = 0
    seen = set()
    for t in toks:
        if t in seen:
            continue
        seen.add(t)
        v = vmap.get(t)
        if v is not None:
            hits += 1
            for i in range(dim):
                s[i] += v[i]
    if not hits:
        return None, 0
    n = math.sqrt(sum(x * x for x in s)) or 1.0
    return [x / n for x in s], hits


def rank_rrf(db, text, commands=None, ground=None, limit=8):
    """Fuse lexical/BM25F score and Int8 static semantic cosine via RRF (k=60)."""
    input_norm = norm(text)
    input_tokens = expand_en_tokens(tokens(text))
    dim, vmap = _get_sem(db, commands, ground)
    qv, qhits = _embed_tokens(input_tokens, dim, vmap)
    all_items = list(db.get("entries", []))
    for c in (commands or []):
        all_items.append(command_entry(c))
    for g in (ground or []):
        all_items.append(g)
    lex_list = []
    sem_list = []
    lex_by_id = {}
    sem_by_id = {}
    item_by_id = {}
    for it in all_items:
        did = it["id"]
        item_by_id[did] = it
        ls = score_entry(it, input_norm, input_tokens)
        lex_by_id[did] = ls
        if ls > 0:
            lex_list.append((ls, did))
        ss = 0.0
        if qv is not None and qhits >= 2:
            dtoks = tokens((it.get("question") or it.get("q") or "") + " " + " ".join(it.get("keywords", [])))
            dv, _ = _embed_tokens(dtoks, dim, vmap)
            if dv is not None:
                ss = sum(qv[i] * dv[i] for i in range(dim))
        sem_by_id[did] = ss
        if ss > 0.35:
            sem_list.append((ss, did))
    lex_list.sort(key=lambda x: -x[0])
    sem_list.sort(key=lambda x: -x[0])
    r_lex = {did: i + 1 for i, (_, did) in enumerate(lex_list)}
    r_sem = {did: i + 1 for i, (_, did) in enumerate(sem_list[:50])}
    fused = []
    for did in set(r_lex) | set(r_sem):
        rl = r_lex.get(did)
        rs = r_sem.get(did)
        rrf = (1.0 / (60 + rl) if rl else 0.0) + (1.0 / (60 + rs) if rs else 0.0)
        fused.append((rrf, lex_by_id[did], sem_by_id[did], item_by_id[did], qhits))
    fused.sort(key=lambda x: (-x[0], -x[2], -x[1]))
    return fused[:limit]


def score_entry(entry, input_norm, input_tokens, explain=None, allow_spaceless=False):
    if entry.get("whole"):  # small talk that only answers a question made of nothing else
        return 0.0
    it = input_tokens if type(input_tokens) is tuple else tuple(input_tokens)
    input_nosp = input_norm.replace(" ", "") if (allow_spaceless and input_norm) else ""
    score = 0.0
    for raw in entry["keywords"]:
        prep = _prep_kw(raw)
        if prep is None:
            continue
        kw, is_multi, words = prep
        if is_multi:
            # Multi-word keyword: exact substring wins (but only for phrases of
            # at least 5 chars: "up d" must not match inside "backup di");
            # spaceless match runs only in Pass 2 fallback (fused words like "come tichiami").
            if len(kw) >= 5 and (" " + kw) in (" " + input_norm):
                score += 2
                if explain is not None:
                    explain.append(f"  +2.00 phrase '{kw}'")
                continue
            if allow_spaceless:
                kw_nosp = kw.replace(" ", "")
                if len(kw_nosp) >= 6 and kw_nosp in input_nosp:
                    score += 2
                    if explain is not None:
                        explain.append(f"  +2.00 spaceless-phrase '{kw}'")
                    continue
            if len(words) < 2:
                continue
            total, all_found = 0.0, True
            for w in words:
                b = _word_best_t(w, it)
                if not b:
                    all_found = False
                    break
                total += b
            if all_found:
                gain = 2 * (total / len(words))
                score += gain
                if explain is not None:
                    explain.append(f"  +{gain:.2f} fuzzy-phrase '{kw}'")
            continue
        best = _word_best_t(kw, it)
        if best:
            score += best
            if explain is not None:
                explain.append(f"  +{best:.2f} '{kw}'")
    if input_norm and score < 1.5:
        score += _title_bm25(entry, it, explain=explain)
    return score


def pool(db):
    # Smalltalk goes last so knowledge-base entries win ties (mirrors app.js).
    return db["entries"] + db.get("smalltalk", [])


CTX_CONFIDENT = 2.0   # pass-1 score at/above which context is never consulted
CTX_MIN = 2.0         # a contextual candidate must reach this combined score
CTX_CAP = 24          # max context tokens carried from the previous entry
CTX_MAX_TOKENS = 4    # context applies to follow-up inputs (<= this many content words)


def ctx_tokens(entry, cap=CTX_CAP):
    """Content words of the previous entry (question + keywords), deduped."""
    seen = []
    for src in [entry["question"]] + entry["keywords"]:
        for t in tokens(src):
            if t not in seen:
                seen.append(t)
    return seen[:cap]


# ---------------------------------------------------------------------------
# Fast-path ROUTING mirror of tools.js detect(): same checks, same order.
# Answers here are signatures (kind:payload), enough for trajectory gates;
# the real rendered answers live in tools.js and are tested by T6 (node).
# ---------------------------------------------------------------------------

def _valid_cron_field(v, lo, hi):
    for part in v.split(","):
        m = re.match(r"^(\*|\d+|\d+-\d+)(?:/\d+)?$", part)
        if not m:
            return False
        nums = [int(n) for n in re.findall(r"\d+", part)][:2]
        if any(n < lo or n > hi for n in nums):
            return False
    return True


def _valid_cron(expr):
    expr = re.sub(r"\s+", " ", expr.strip())
    f = expr.split(" ")
    if len(f) != 5:
        return False
    limits = [(0, 59), (0, 23), (1, 31), (1, 12), (0, 7)]
    return all(_valid_cron_field(v, lo, hi) for v, (lo, hi) in zip(f, limits))


def _eval_arith(expr):
    s = expr.replace(",", ".")
    s = re.sub(r"\s+", "", s)
    if not s or len(s) > 80 or not re.match(r"^[\d+\-*/().%^]+$", s):
        return None
    pos = [0]

    def expr_():
        v = term()
        while pos[0] < len(s) and s[pos[0]] in "+-":
            op = s[pos[0]]; pos[0] += 1
            r = term()
            if r is None or v is None:
                return None
            v = v + r if op == "+" else v - r
        return v

    def term():
        v = factor()
        while pos[0] < len(s) and s[pos[0]] in "*/%":
            op = s[pos[0]]; pos[0] += 1
            r = factor()
            if r is None or v is None:
                return None
            if op == "*":
                v = v * r
            elif op == "%":
                v = v % r if r else float("inf")
            else:
                v = v / r if r else float("inf")
        return v

    def factor():
        v = unary()
        if pos[0] < len(s) and s[pos[0]] == "^":
            pos[0] += 1
            r = factor()
            if r is None or v is None:
                return None
            v = v ** r
        return v

    def unary():
        if pos[0] < len(s) and s[pos[0]] == "-":
            pos[0] += 1
            u = unary()
            return None if u is None else -u
        if pos[0] < len(s) and s[pos[0]] == "+":
            pos[0] += 1
            return unary()
        return atom()

    def atom():
        if pos[0] < len(s) and s[pos[0]] == "(":
            pos[0] += 1
            v = expr_()
            if pos[0] >= len(s) or s[pos[0]] != ")":
                return None
            pos[0] += 1
            return v
        m = re.match(r"\d+(?:\.\d+)?", s[pos[0]:])
        if not m:
            return None
        pos[0] += len(m.group(0))
        return float(m.group(0))

    out = expr_()
    if out is None or pos[0] != len(s) or out in (float("inf"), float("-inf")) or out != out:
        return None
    return out


def _valid_ip(ip):
    parts = ip.split(".")
    return len(parts) == 4 and all(p.isdigit() and 0 <= int(p) <= 255 for p in parts)


def fastpath(text, ports=None):
    """Mirror of tools.js detect() ROUTING: returns (kind, signature) or None."""
    t = str(text).strip()
    m = re.search(r"\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]*", t)
    if m:
        return ("jwt", "jwt:" + m.group(0)[:24])
    m = re.search(r"\b(\d{1,3}(?:\.\d{1,3}){3})/(\d{1,2})\b", t)
    if m and _valid_ip(m.group(1)) and int(m.group(2)) <= 32:
        return ("subnet", f"subnet:{m.group(1)}/{m.group(2)}")
    m = re.search(r"\bchmod\s+([0-7]{3,4})\b", t, re.I) or \
        re.search(r"(?:^|\s)((?:[r-][w-][xsS-]){2}[r-][w-][xtT-])(?:\s|$)", t)
    if m:
        return ("chmod", "chmod:" + m.group(1))
    m = re.search(r"(?:^|\s)((?:[\d*/,-]+\s+){4}[\d*/,-]+)(?:\s|$)", t)
    if m and (re.search(r"\bcron", t, re.I) or re.search(r"[*/]", m.group(1))) and _valid_cron(m.group(1)):
        return ("cron", "cron:" + re.sub(r"\s+", " ", m.group(1).strip()))
    m = re.search(r"@(?:reboot|yearly|annually|monthly|weekly|daily|midnight|hourly)\b", t)
    if m:
        return ("cron", "cron:" + m.group(0))
    m = re.match(r"^\s*(?:\S+\s+){0,2}porta\s+(\d{1,5})\s*[?!.]*\s*$", t, re.I)
    if m and ports and m.group(1) in ports:
        return ("port", "port:" + m.group(1))
    m = re.search(r"\b(1[4-9]\d{8}|2[0-2]\d{8})(\d{3})?\b", t)
    if m and (re.search(r"\b(timestamp|epoch|unix)\b", t, re.I) or t == m.group(0)):
        return ("epoch", "epoch:" + m.group(0))
    if re.search(r"\b(che\s+or[ae]\s+(sono|e|è)|dimmi\s+l'?ora|che\s+giorno\s+(e|è)(\s+oggi)?|data\s+di\s+oggi|oggi\s+che\s+giorno|in\s+che\s+anno\s+siamo|quanti\s+ne\s+abbiamo\s+oggi)\b", t, re.I):
        return ("datetime", "datetime:now")
    at = re.sub(r"^(quanto\s+fa|quant'?\s*e'?|calcola(?:mi)?|sai\s+fare|sai\s+calcolare|dimmi\s+quanto\s+fa)\s*", "", t, flags=re.I)
    at = re.sub(r"[?=\s]+$", "", at)
    if re.match(r"^[\d\s+\-*/().,%^]+$", at) and re.search(r"\d", at) and re.search(r"(?!^)[+*/%^]|(?!^)-", at):
        v = _eval_arith(at)
        if v is not None:
            return ("arith", f"arith:{at.strip()}={v:g}")
    return None


CMD_MIN = 2.0         # a command card must reach this score AND strictly beat the KB
GROUND_MIN = 2.0      # same contract for the ground-truth layer (ground.json)


def command_md(card):
    """Render a command card as chat markdown (app.js mirrors this shape)."""
    md = "**" + card["q"] + "**\n\n```bash\n" + card["cmd"] + "\n```\n" + card["note"]
    md += f"\n\n[Scheda completa dei comandi →](comandi/{card['group']}/#{card['id']})"
    return md


def command_entry(card):
    """Wrap a card as a pseudo-entry so the runtime treats it like an answer."""
    return {
        "id": "cmd/" + card["id"],
        "question": card["q"],
        "keywords": card["keywords"],
        "answers": [command_md(card)],
        "suggest": card.get("related", []),
        "kind": "command",
        "group": card["group"],
        "cardId": card["id"],
    }




def load_guard(root=None):
    """The optional refusal layer (guard.json) as a pseudo-entry; None when absent."""
    try:
        g = json.load(open(f"{root or ROOT}/guard.json"))
    except FileNotFoundError:
        return None
    return {"id": "guard/rifiuto", "question": "rifiuto", "keywords": g["phrases"],
            "answers": [g["refusal"]], "suggest": [], "kind": "guard"}


def known_questions(root=None):
    """Every question the gates know as legitimate: KB, ground and card
    canonicals, tests.json, convos and trajectories. Used by no-steal gates."""
    root = root or ROOT
    db = json.load(open(f"{root}/faq.json"))
    qs = [e["question"] for e in db["entries"]] + [g["question"] for g in load_ground(root)]
    qs += [c["q"] for c in json.load(open(f"{root}/commands.json"))["cards"]]
    qs += [t["q"] for t in json.load(open(f"{root}/tests.json"))]
    for sess in json.load(open(f"{root}/convos.json")):
        qs += [t["q"] for t in sess["turns"]]
    for tr in json.load(open(f"{root}/trajectories.json")):
        qs += [t["q"] for t in tr.get("turns", tr.get("steps", [])) if isinstance(t, dict) and "q" in t]
    return qs


_GUARD = []


def guard_hit(text, guard=False):
    """The refusal pseudo-entry if the input contains a guard phrase WHOLE,
    word-aligned, else None. Deliberately not the fuzzy scorer: summing
    near-misses of two different phrases ("mi spia il telefono") would refuse
    a victim's question. Mirrors app.js guardHit()."""
    if guard is False:
        if not _GUARD:
            _GUARD.append(load_guard())
        guard = _GUARD[0]
    if not guard or not guard["keywords"]:
        return None
    padded = " " + norm(text) + " "
    return guard if any(" " + p + " " in padded for p in guard["keywords"]) else None


FIT_MIN = 0.6         # an entry must score this to compete with the best one on specificity
FIT_CAP = 2.0         # score counted at most once as a full phrase: stacked keywords buy nothing
FIT_COVERAGE = 2.0    # weight of the share of the question the entry's words explain
FIT_TITLE = 1.0       # weight of the share its title alone explains


@lru_cache(maxsize=16384)
def _vocab(question, keywords):
    """(title words, title plus keyword words) of an entry, normalized."""
    title = tuple(dict.fromkeys(norm(question).split(" ")))
    allw = dict.fromkeys(title)
    for k in keywords:
        allw.update(dict.fromkeys(norm(k).split(" ")))
    return title, tuple(allw)


def _share(words, toks, exps):
    """Idf-weighted share of the question that a list of words accounts for."""
    if not toks:
        return 1.0
    idf, _ = _corpus_idf(str(Path(__file__).parent))
    top = max(idf.values()) if idf else 1.0
    wset = set(words)
    hit = tot = 0.0
    for t, exp in zip(toks, exps):
        w = idf.get(t, top)
        tot += w
        if any(x in wset or any(_word_best_t(y, (x,)) >= 0.8 for y in words) for x in exp):
            hit += w
    return hit / tot


def _most_specific(kb, kb_score, near, cards, input_norm, text):
    """Mirror of engine.js mostSpecific(): the entry whose words explain most of
    the question wins over the one with more nested keywords."""
    toks = tokens(text)
    toks = [t for t in toks if t not in FILLERS] or toks
    if len(toks) < 2:
        return kb, kb_score
    exps = [expand_en_tokens([t]) for t in toks]

    def fit(e, sc):
        title, allw = _vocab(e.get("question") or e.get("q") or "", tuple(e.get("keywords") or ()))
        return (min(sc, FIT_CAP) + FIT_COVERAGE * _share(allw, toks, exps)
                + FIT_TITLE * _share(title, toks, exps))

    def pinned(e):
        return any(norm(k) == input_norm for k in e["keywords"])

    if pinned(kb):
        return kb, kb_score
    for e, sc in near:
        if pinned(e):
            return e, sc
    out, out_s, top, card = kb, kb_score, fit(kb, kb_score), None
    for e, sc in near:
        if e is kb:
            continue
        f = fit(e, sc)
        if f > top:
            top, out, out_s = f, e, sc
    for c, sc in cards:
        f = fit(c, sc)
        if f > top:
            top, card = f, (command_entry(c), sc)
    return card if card else (out, out_s)


def match(db, text, ctx=None, commands=None, ground=None, guard=False):
    """ctx = the previously matched KB entry (or None). Mirrors app.js:
    a weak direct match is retried with the previous entry's tokens added,
    but a contextual candidate counts only if the NEW input contributed
    (combined score > score from context tokens alone). commands = the
    command-card pool (commands.json): consulted after the KB, and a card
    wins only if it reaches CMD_MIN and STRICTLY beats the KB score, so
    every KB canonical keeps routing to its entry (ties favor the KB)."""
    # Refusal layer first: a guard phrase beats every other layer (mirrors app.js).
    g = guard_hit(text, guard)
    if g is not None:
        return g, 2.0
    input_norm = norm(text)
    input_tokens = expand_en_tokens(tokens(text))
    for e in db.get("smalltalk", []):
        if e.get("whole") and input_norm in [norm(k) for k in e["keywords"]]:
            return e, 2.0
    best, best_score = None, 0.0
    near, cards = [], []
    for entry in pool(db):
        s = score_entry(entry, input_norm, input_tokens, allow_spaceless=False)
        if s >= FIT_MIN and entry.get("slug"):
            near.append((entry, s))
        if s > best_score:
            best_score, best = s, entry
    if best is None:
        for entry in pool(db):
            s = score_entry(entry, input_norm, input_tokens, allow_spaceless=True)
            if s > best_score:
                best_score, best = s, entry
    # Score direct command cards early so a confident command query (e.g. "cosa fa rm -rf / ?")
    # is never hijacked by the previous turn's contextual rescue.
    bc, sc = None, 0.0
    if commands:
        for card in commands:
            s = score_entry(card, input_norm, input_tokens)
            if s >= CMD_MIN:
                cards.append((card, s))
            if s > sc:
                sc, bc = s, card
    if (ctx is not None and best_score < CTX_CONFIDENT and sc < CMD_MIN
            and len(input_tokens) <= CTX_MAX_TOKENS):
        extra = [t for t in ctx_tokens(ctx) if t not in input_tokens]
        if extra:
            combined = input_tokens + extra
            b2, s2 = None, 0.0
            for entry in db["entries"]:
                if entry["id"] == ctx["id"]:
                    continue
                comb = score_entry(entry, input_norm, combined)
                if comb <= s2 or comb < CTX_MIN:
                    continue
                if comb > score_entry(entry, "", extra):  # new input contributed
                    b2, s2 = entry, comb
            # command cards join the contextual rescue (entries win ties)
            for card in (commands or []):
                if ctx.get("id") == "cmd/" + card["id"]:
                    continue
                comb = score_entry(card, input_norm, combined)
                if comb <= s2 or comb < CTX_MIN:
                    continue
                if comb > score_entry(card, "", extra):
                    b2, s2 = command_entry(card), comb
            if b2 is not None and s2 > best_score:
                return b2, s2
    # Ground-truth candidate (ground.json): scored here so the card rescue
    # below can be required to beat it too (a bare tool-name rescue must not
    # shadow a classic question the ground layer answers properly).
    bg, sg = None, 0.0
    for g in (ground or []):
        s = score_entry(g, input_norm, input_tokens)
        if s > sg:
            sg, bg = s, g
    if commands:
        bc, sc = None, 0.0
        for card in commands:
            s = score_entry(card, input_norm, input_tokens)
            if s > sc:
                sc, bc = s, card
        # a card answers when it clearly wins, OR as a rescue when the KB
        # has nothing at all (bare tool names: hadolint, composerize...) -
        # but the rescue must also beat the ground-truth candidate
        if bc is not None and sc > best_score and (
                sc >= CMD_MIN or (sc >= 1.0 and sc > sg
                                  and best_score < db["config"]["matchThreshold"])):
            return command_entry(bc), sc
    # Ground-truth layer: same contract as the cards - it answers only if it
    # reaches GROUND_MIN and STRICTLY beats the KB score (or the KB result is
    # an encyclopedic deflector), plus the same bare-entity rescue when the
    # KB has nothing at all. Mirrors app.js; the whole gate suite runs with
    # ground loaded to prove no-steal.
    kb = best if (best and best_score >= db["config"]["matchThreshold"]) else None
    if bg is not None:
        deflector = kb is not None and kb["id"] in ("st-cultura-generale", "st-matematica")
        if (sg >= GROUND_MIN and (kb is None or sg > best_score or deflector)) or \
                (sg >= 1.0 and kb is None):
            return bg, sg
    if kb is not None:
        if kb.get("slug"):
            return _most_specific(kb, best_score, near, cards, input_norm, text)
        return kb, best_score
    # Semantic RRF Rescue (Phase 2): only when lexical/BM25F/ctx/cmd/ground found nothing >= threshold
    rrf_hits = rank_rrf(db, text, commands=commands, ground=ground, limit=3)
    if rrf_hits:
        _, lex0, sem0, it0, qhits = rrf_hits[0]
        sem1 = rrf_hits[1][2] if len(rrf_hits) > 1 else 0.0
        if qhits >= 2 and ((sem0 >= 0.72 and sem0 - sem1 >= 0.04) or (lex0 >= 0.4 and sem0 >= 0.65)):
            return it0, max(best_score, round(sem0, 3))
    return None, best_score


def explain_query(db, text):
    input_norm = norm(text)
    input_tokens = expand_en_tokens(tokens(text))
    scored = []
    for entry in pool(db):
        detail = []
        s = score_entry(entry, input_norm, input_tokens, detail)
        if s > 0:
            scored.append((s, entry["id"], detail))
    scored.sort(key=lambda x: -x[0])
    print(f"query: {text!r}  ->  tokens {input_tokens}")
    for s, eid, detail in scored[:8]:
        print(f"{s:5.2f}  {eid}")
        for line in detail:
            print(line)


def load_ground(root=None):
    """The optional ground-truth layer (ground.json); [] when absent."""
    try:
        return json.load(open(f"{root or ROOT}/ground.json"))["entries"]
    except FileNotFoundError:
        return []


def run_tests(db):
    tests = json.load(open(f"{ROOT}/tests.json"))
    ground = load_ground()
    ids = {e["id"] for e in pool(db)}
    bad_refs = [t for t in tests if t["expect"] is not None and t["expect"] not in ids]
    failures = []
    for t in tests:
        got, score = match(db, t["q"], ground=ground)
        got_id = got["id"] if got else None
        if got_id != t["expect"]:
            failures.append((t["q"], t["expect"], got_id, score))
    print(f"tests: {len(tests) - len(failures)}/{len(tests)} passed")
    for q, want, got_id, score in failures:
        print(f"  FAIL {q!r}: want {want}, got {got_id} ({score:.2f})")
    for t in bad_refs:
        print(f"  BAD REF: test {t['q']!r} expects unknown id {t['expect']!r}")

    # English query battery (tests_en.json): verifies EN->IT bridge parity
    en_failures = []
    en_path = f"{ROOT}/tests_en.json"
    try:
        en_tests = json.load(open(en_path))
    except FileNotFoundError:
        en_tests = []
    if en_tests:
        for t in en_tests:
            got, score = match(db, t["q"], ground=ground)
            got_id = got["id"] if got else None
            if got_id != t["expect"]:
                en_failures.append((t["q"], t["expect"], got_id, score))
        print(f"en tests: {len(en_tests) - len(en_failures)}/{len(en_tests)} passed")
        for q, want, got_id, score in en_failures:
            print(f"  EN FAIL {q!r}: want {want}, got {got_id} ({score:.2f})")

    # Curated English pack gate (faq-en.json): 100% ID validity, unique slugs, zero long dashes, routing parity
    en_pack_failures = []
    en_pack_path = f"{ROOT}/faq-en.json"
    try:
        en_pack = json.load(open(en_pack_path)).get("entries", {})
    except FileNotFoundError:
        en_pack = {}
    if en_pack:
        en_db = {
            "config": db.get("config", {}),
            "smalltalk": db.get("smalltalk", []),
            "entries": [
                dict(e, keywords=list(e["keywords"]) + list(en_pack[e["id"]].get("keywords", [])))
                if e["id"] in en_pack else e
                for e in db["entries"]
            ],
        }
        seen_en_slugs = set()
        for eid, edata in en_pack.items():
            if eid not in ids:
                en_pack_failures.append((eid, "unknown id in faq.json"))
                continue
            sl = edata.get("slug", "")
            if not sl or sl in seen_en_slugs:
                en_pack_failures.append((eid, f"duplicate/empty slug {sl!r}"))
            seen_en_slugs.add(sl)
            if "\u2014" in edata.get("answer", "") or "\u2013" in edata.get("answer", ""):
                en_pack_failures.append((eid, "long dash in EN answer"))
            got, score = match(en_db, edata["question"], ground=ground)
            got_id = got["id"] if got else None
            if got_id != eid:
                en_pack_failures.append((eid, f"question routed to {got_id} ({score:.2f})"))
        print(f"en-pack: {len(en_pack) - len(en_pack_failures)}/{len(en_pack)} passed")
        for eid, reason in en_pack_failures:
            print(f"  EN-PACK FAIL {eid}: {reason}")

    # entries with no test coverage
    covered = {t["expect"] for t in tests}
    uncovered = [e["id"] for e in pool(db) if e["id"] not in covered]
    if uncovered:
        print(f"untested entries ({len(uncovered)}): {', '.join(uncovered)}")

    # keyword collisions: same normalized keyword owned by several entries
    owners = defaultdict(list)
    for e in pool(db):
        for k in e["keywords"]:
            owners[norm(k)].append(e["id"])
    shared = {k: v for k, v in owners.items() if len(v) > 1}
    if shared:
        print(f"shared keywords ({len(shared)}) – earliest entry wins bare-keyword ties:")
        for k, v in sorted(shared.items()):
            print(f"  '{k}': {', '.join(v)}")
    return 1 if failures or bad_refs or en_failures or en_pack_failures else 0


if __name__ == "__main__":
    db = json.load(open(f"{ROOT}/faq.json"))
    if len(sys.argv) > 1:
        explain_query(db, " ".join(sys.argv[1:]))
    else:
        sys.exit(run_tests(db))
