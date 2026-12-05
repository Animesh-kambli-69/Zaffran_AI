import React, { useEffect, useState } from "react";

import { AGENT_URL as AGENT_API_URL, authedFetch } from "../api.js";

export default function RagDashboard() {
  const [documents, setDocuments] = useState([]);
  const [totalChunks, setTotalChunks] = useState(0);
  const [retrievalMode, setRetrievalMode] = useState("keyword");
  const [statusMsg, setStatusMsg] = useState("");
  const [dragging, setDragging] = useState(false);

  // Quick create / view & edit form
  const [filename, setFilename] = useState("");
  const [content, setContent] = useState("");
  const [editingFile, setEditingFile] = useState(null);
  const [isReadOnly, setIsReadOnly] = useState(false);

  // Live RAG retrieval tester
  const [testQuery, setTestQuery] = useState("");
  const [queryResult, setQueryResult] = useState(null);

  async function handleViewEdit(name) {
    setStatusMsg(`Loading ${name}...`);
    try {
      const res = await authedFetch(`${AGENT_API_URL}/api/rag/documents/${encodeURIComponent(name)}`);
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg(`Could not open ${name}: ${data.detail || "Unknown error"}`);
        return;
      }
      setEditingFile(data.filename);
      setFilename(data.filename);
      setContent(data.content || "");
      setIsReadOnly(!data.editable);
      setStatusMsg(data.editable ? `Editing "${data.filename}" — make changes and click Save & Re-Index.` : `Viewing extracted text from "${data.filename}" (PDF is read-only).`);
    } catch {
      setStatusMsg("Could not load file from AI Agent.");
    }
  }

  function resetEditor() {
    setEditingFile(null);
    setFilename("");
    setContent("");
    setIsReadOnly(false);
  }

  useEffect(() => {
    loadDocuments();
  }, []);

  async function loadDocuments() {
    try {
      const res = await authedFetch(`${AGENT_API_URL}/api/rag/documents`);
      const data = await res.json();
      setDocuments(data.documents || []);
      setTotalChunks(data.total_chunks || 0);
      setRetrievalMode(data.retrieval_mode || "keyword");
    } catch {
      setStatusMsg("Could not reach Python AI Agent on :8002.");
    }
  }

  async function uploadFileObject(file) {
    if (file.name.toLowerCase().endsWith(".pdf")) {
      const b64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      await uploadDocument(file.name, null, b64);
      return;
    }
    const text = await file.text();
    await uploadDocument(file.name, text, null);
  }

  async function uploadDocument(name, text, contentBase64 = null) {
    if (!name.trim() || (!text?.trim() && !contentBase64)) return;
    setStatusMsg(`Uploading & indexing ${name}...`);
    try {
      const body = contentBase64
        ? { filename: name, content_base64: contentBase64 }
        : { filename: name, content: text };
      const res = await authedFetch(`${AGENT_API_URL}/api/rag/documents`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg(`Upload failed: ${data.detail || "Unknown error"}`);
        return;
      }
      setDocuments(data.documents || []);
      setTotalChunks(data.total_chunks || 0);
      setStatusMsg(`Indexed "${data.filename}" — Total chunks: ${data.total_chunks}`);
      setFilename("");
      setContent("");
    } catch {
      setStatusMsg("Upload failed: Python AI Agent not reachable on :8002.");
    }
  }

  async function handleDelete(name) {
    setStatusMsg(`Deleting ${name}...`);
    try {
      const res = await authedFetch(`${AGENT_API_URL}/api/rag/documents/${encodeURIComponent(name)}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (res.ok) {
        setDocuments(data.documents || []);
        setTotalChunks(data.total_chunks || 0);
        setStatusMsg(`Deleted "${name}" and re-indexed (${data.total_chunks} chunks).`);
      }
    } catch {
      setStatusMsg("Delete failed.");
    }
  }

  async function handleTestQuery(e) {
    e.preventDefault();
    if (!testQuery.trim()) return;
    try {
      const res = await authedFetch(`${AGENT_API_URL}/api/rag/query`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: testQuery }),
      });
      setQueryResult(await res.json());
    } catch {
      setQueryResult({ matched: false, message: "AI Agent not reachable on :8002." });
    }
  }

  function handleDrop(e) {
    e.preventDefault();
    setDragging(false);
    const files = Array.from(e.dataTransfer.files || []);
    files.forEach((f) => uploadFileObject(f));
  }

  return (
    <main className="grid">
      {/* Left: Upload & Indexed Documents */}
      <section className="side-stack">
        <div className="card">
          <div className="card-header">
            <h2>Upload RAG Knowledge Files (.md / .txt / .pdf)</h2>
            <span className="badge badge-info">{totalChunks} Indexed Chunks • {retrievalMode} search</span>
          </div>

          <div
            className={`dropzone ${dragging ? "dropzone-active" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
          >
            <p>Drag & drop `.md`, `.txt`, or `.pdf` files here, or pick from your computer</p>
            <input
              type="file"
              accept=".md,.txt,.pdf"
              multiple
              onChange={(e) => {
                Array.from(e.target.files || []).forEach((f) => uploadFileObject(f));
                e.target.value = "";
              }}
            />
          </div>

          {statusMsg && <p className="status-line">{statusMsg}</p>}
        </div>

        <div className="card">
          <div className="card-header">
            <h2>Indexed Knowledge Base Documents ({documents.length})</h2>
            <button className="btn btn-small" onClick={loadDocuments}>
              Refresh
            </button>
          </div>

          <ul className="log-list rag-doc-list">
            {documents.length === 0 ? (
              <li>No documents indexed yet. Upload a `.md` or `.txt` file above.</li>
            ) : (
              documents.map((doc) => (
                <li key={doc.filename} className="rag-doc-item">
                  <div>
                    <strong>{doc.filename}</strong>{" "}
                    <span className="muted">
                      ({doc.chunk_count} chunks • {doc.size_bytes} bytes)
                    </span>
                    <div className="doc-preview">{doc.preview}...</div>
                  </div>
                  <div style={{ display: "flex", gap: "6px", flexShrink: 0 }}>
                    <button className="btn btn-small" onClick={() => handleViewEdit(doc.filename)}>
                      {doc.filename.toLowerCase().endsWith(".pdf") ? "View" : "View / Edit"}
                    </button>
                    <button className="btn btn-danger-small" onClick={() => handleDelete(doc.filename)}>
                      Delete
                    </button>
                  </div>
                </li>
              ))
            )}
          </ul>
        </div>
      </section>

      {/* Right: Quick Author + Live RAG Retrieval Tester */}
      <aside className="side-stack">
        <section className="card">
          <div className="card-header">
            <h2>{editingFile ? (isReadOnly ? `Viewing: ${editingFile}` : `Editing: ${editingFile}`) : "Create / Paste Knowledge Document"}</h2>
            {editingFile && (
              <button type="button" className="btn btn-small" onClick={resetEditor}>
                New File
              </button>
            )}
          </div>
          <form
            className="rag-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (isReadOnly) return;
              uploadDocument(filename, content);
              setEditingFile(null);
            }}
          >
            <input
              type="text"
              placeholder="Filename (e.g., pricing.md)"
              value={filename}
              readOnly={Boolean(editingFile)}
              onChange={(e) => setFilename(e.target.value)}
            />
            <textarea
              rows={10}
              placeholder={"## Section Title\nWrite approved facts here..."}
              value={content}
              readOnly={isReadOnly}
              onChange={(e) => setContent(e.target.value)}
            />
            {isReadOnly ? (
              <p className="muted" style={{ margin: 0 }}>
                PDF files are extracted read-only. To edit, copy the text into a new <code>.md</code> file.
              </p>
            ) : (
              <button type="submit" className="btn btn-accent">
                {editingFile ? "Save Changes & Re-Index RAG" : "Save & Re-Index RAG"}
              </button>
            )}
          </form>
        </section>

        <section className="card">
          <h2>Test Live RAG Retrieval</h2>
          <form className="text-input-row" onSubmit={handleTestQuery}>
            <input
              type="text"
              placeholder="Ask a question (e.g., What insurance do you accept?)"
              value={testQuery}
              onChange={(e) => setTestQuery(e.target.value)}
            />
            <button type="submit" className="btn btn-primary">
              Test
            </button>
          </form>

          {queryResult && (
            <div className={`rag-result ${queryResult.matched ? "rag-hit" : "rag-miss"}`}>
              {queryResult.matched ? (
                <>
                  <div className="ok">
                    <strong>MATCHED</strong> • Source: {queryResult.source} (Score: {queryResult.score})
                  </div>
                  <p>
                    <strong>{queryResult.title}:</strong> {queryResult.body}
                  </p>
                </>
              ) : (
                <div className="err">
                  <strong>NO MATCH</strong> — {queryResult.message}
                </div>
              )}
            </div>
          )}
        </section>
      </aside>
    </main>
  );
}
