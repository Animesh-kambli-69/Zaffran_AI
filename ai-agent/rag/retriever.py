import hashlib
import json
import math
import os
import re
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

STOPWORDS = {
    "a", "an", "the", "is", "are", "was", "were", "be", "been", "to", "of", "in", "for", "on", "with", "at", "by",
    "from", "as", "it", "this", "that", "do", "does", "did", "can", "could", "would", "should", "i", "you", "we",
    "they", "me", "my", "your", "our", "what", "when", "where", "how", "about", "tell", "please", "have", "has",
    "had", "or", "and", "if", "any", "hi",
}


def _tokenize(text: str) -> List[str]:
    return [t for t in re.findall(r"[a-z0-9]+", text.lower()) if len(t) > 1 and t not in STOPWORDS]


def _split_body(body: str, max_chars: int = 700) -> List[str]:
    if len(body) <= max_chars:
        return [body]
    sentences = re.split(r"(?<=[.!?])\s+", body)
    out, cur = [], ""
    for s in sentences:
        if cur and len(cur) + len(s) + 1 > max_chars:
            out.append(cur)
            cur = s
        else:
            cur = f"{cur} {s}".strip()
    if cur:
        out.append(cur)
    return out


def _cosine(a: List[float], b: List[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    return dot / (na * nb) if na and nb else 0.0


class GroundedKnowledgeBase:
    """
    Approved-documents retriever.
      * Semantic mode: embeddings (cosine similarity, similarity threshold) when an embedder is provided.
      * Keyword mode: TF-IDF fallback when no embedder is configured or the embedding call fails.
    Returns nothing (never a guess) when no chunk clears the relevance threshold.
    """

    def __init__(self, kb_dir: Path, embedder=None, min_similarity: Optional[float] = None, cache_path: Optional[Path] = None):
        self.kb_dir = Path(kb_dir)
        self.embedder = embedder
        self.min_similarity = min_similarity if min_similarity is not None else float(os.getenv("RAG_MIN_SIMILARITY", "0.6"))
        self.cache_path = Path(cache_path) if cache_path else Path(__file__).resolve().parent.parent / ".cache" / "embeddings.json"
        self.chunks: List[Dict[str, Any]] = []
        self.doc_freq: Dict[str, int] = {}
        self.mode = "keyword"
        self._load()

    # ---------- loading ----------
    def _files(self) -> List[Path]:
        if not self.kb_dir.exists():
            self.kb_dir.mkdir(parents=True, exist_ok=True)
            return []
        return sorted(
            list(self.kb_dir.glob("*.md"))
            + list(self.kb_dir.glob("*.txt"))
            + list(self.kb_dir.glob("*.pdf"))
        )

    @staticmethod
    def _read_text(f: Path) -> str:
        if f.suffix.lower() == ".pdf":
            try:
                from pypdf import PdfReader

                reader = PdfReader(str(f))
                return "\n\n".join((page.extract_text() or "").strip() for page in reader.pages).strip()
            except Exception:
                return ""
        return f.read_text(encoding="utf-8", errors="ignore")

    def _load(self):
        self.chunks, self.doc_freq = [], {}
        for f in self._files():
            content = self._read_text(f)
            sections = re.split(r"\n##\s+", content)
            added = False
            for idx, sec in enumerate(sections):
                sec = sec.strip()
                if not sec or (idx == 0 and sec.startswith("# ") and len(sections) > 1):
                    continue
                lines = sec.splitlines()
                title = lines[0].lstrip("# ").strip()
                body = " ".join(l.strip() for l in lines[1:] if l.strip()) or title
                for piece in _split_body(body):
                    self._add_chunk(f.name, title, piece)
                    added = True
            if not added and content.strip():
                for piece in _split_body(content.strip()):
                    self._add_chunk(f.name, f.stem, piece)

    def _add_chunk(self, source: str, title: str, body: str):
        tokens = _tokenize(f"{title} {body}")
        self.chunks.append({"source": source, "title": title, "body": body, "tokens": tokens, "vector": None})
        for t in set(tokens):
            self.doc_freq[t] = self.doc_freq.get(t, 0) + 1

    def reload(self) -> int:
        self._load()
        return len(self.chunks)

    def list_documents(self) -> List[Dict[str, object]]:
        docs = []
        for f in self._files():
            text = self._read_text(f)
            docs.append({
                "filename": f.name,
                "size_bytes": f.stat().st_size,
                "chunk_count": sum(1 for c in self.chunks if c["source"] == f.name),
                "preview": text[:160].replace("\n", " "),
            })
        return docs

    # ---------- embeddings ----------
    @staticmethod
    def _key(model: str, text: str) -> str:
        return hashlib.sha256(f"{model}\n{text}".encode()).hexdigest()

    async def build_index(self) -> str:
        """Embed all chunks (cached on disk by content hash). Safe to call after every upload."""
        if not self.embedder or not getattr(self.embedder, "available", True):
            self.mode = "keyword"
            return self.mode
        model = getattr(self.embedder, "embed_model", "embedder")
        cache: Dict[str, List[float]] = {}
        if self.cache_path.exists():
            try:
                cache = json.loads(self.cache_path.read_text(encoding="utf-8"))
            except Exception:
                cache = {}
        texts = [f"{c['title']}\n{c['body']}" for c in self.chunks]
        missing = [t for t in texts if self._key(model, t) not in cache]
        try:
            if missing:
                vectors = await self.embedder.embed(missing, "RETRIEVAL_DOCUMENT")
                for t, v in zip(missing, vectors):
                    cache[self._key(model, t)] = v
                self.cache_path.parent.mkdir(parents=True, exist_ok=True)
                live = {self._key(model, t) for t in texts}
                self.cache_path.write_text(json.dumps({k: v for k, v in cache.items() if k in live}), encoding="utf-8")
            for c, t in zip(self.chunks, texts):
                c["vector"] = cache[self._key(model, t)]
            self.mode = "semantic" if self.chunks else "keyword"
        except Exception:
            for c in self.chunks:
                c["vector"] = None
            self.mode = "keyword"
        return self.mode

    # ---------- retrieval ----------
    def retrieve(self, query: str, min_score: float = 0.22) -> Optional[Tuple[Dict[str, Any], float]]:
        """Keyword TF-IDF retrieval (fallback)."""
        q_tokens = _tokenize(query)
        if not q_tokens or not self.chunks:
            return None
        n_docs = len(self.chunks)
        best, best_score = None, 0.0
        for chunk in self.chunks:
            overlap = set(q_tokens) & set(chunk["tokens"])
            if not overlap:
                continue
            score = sum(math.log((n_docs + 1) / (self.doc_freq.get(t, 1) + 1)) + 1.0 for t in overlap)
            norm = score / (len(set(q_tokens)) * 2.2)
            if norm > best_score:
                best, best_score = chunk, norm
        if best and best_score >= min_score:
            return best, round(best_score, 3)
        return None

    async def search(self, query: str, k: int = 3) -> List[Dict[str, Any]]:
        """Top-k chunks above the relevance threshold; empty list means 'not in the knowledge base'."""
        if self.mode == "semantic" and self.embedder and all(c["vector"] for c in self.chunks):
            try:
                qv = (await self.embedder.embed([query], "RETRIEVAL_QUERY"))[0]
                scored = sorted(((_cosine(qv, c["vector"]), c) for c in self.chunks), key=lambda x: x[0], reverse=True)
                return [
                    {"source": c["source"], "title": c["title"], "text": c["body"], "score": round(s, 3), "mode": "semantic"}
                    for s, c in scored[:k]
                    if s >= self.min_similarity
                ]
            except Exception:
                pass  # fall through to keyword search
        hit = self.retrieve(query)
        if not hit:
            return []
        chunk, score = hit
        return [{"source": chunk["source"], "title": chunk["title"], "text": chunk["body"], "score": score, "mode": "keyword"}]
