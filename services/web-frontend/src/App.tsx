import React, { useEffect, useMemo, useState } from "react";
import {
  getJob,
  getJobResult,
  getUsageCounters,
  getUsageLogs,
  initAdmin,
  listPlatforms,
  savePlatformCredentials,
  ocrImage,
  ocrImages,
  submitJob,
  type OcrResult
} from "./api";

type Tab = "single" | "batch" | "jobs" | "history" | "stats" | "admin";

export function App() {
  const [tab, setTab] = useState<Tab>("single");
  const [apiKey, setApiKey] = useState<string>(() => localStorage.getItem("apiKey") ?? "");
  const [platforms, setPlatforms] = useState<any[]>([]);
  const [selectedProvider, setSelectedProvider] = useState<string>("");

  async function loadPlatforms() {
    try {
      const list = await listPlatforms();
      setPlatforms(list);
    } catch (e) {
      console.error(e);
    }
  }

  useEffect(() => {
    loadPlatforms().catch(() => undefined);
  }, []);

  useEffect(() => {
    localStorage.setItem("apiKey", apiKey);
  }, [apiKey]);

  return (
    <div style={{ maxWidth: 1100, margin: "0 auto", padding: 16, fontFamily: "system-ui" }}>
      <h1 style={{ marginTop: 0 }}>OCR 演示</h1>
      <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span>平台:</span>
          <select 
            value={selectedProvider} 
            onChange={(e) => setSelectedProvider(e.target.value)}
            style={{ padding: 8, minWidth: 150 }}
          >
            <option value="">自动分配</option>
            {platforms.map(p => (
              <option 
                key={p.id} 
                value={p.provider_code} 
                disabled={!p.hasCredentials}
                style={{ color: p.hasCredentials ? "#000" : "#999" }}
              >
                {p.name} {!p.hasCredentials ? "(未配置)" : ""}
              </option>
            ))}
          </select>
        </label>
        <Nav tab={tab} onChange={setTab} />
      </div>
      <div style={{ marginTop: 16 }}>
        {tab === "single" && <SingleOcr provider={selectedProvider} />}
        {tab === "batch" && <BatchOcr provider={selectedProvider} />}
        {tab === "jobs" && <Jobs provider={selectedProvider} />}
        {tab === "history" && <History />}
        {tab === "stats" && <Stats />}
        {tab === "admin" && <Admin onPlatformUpdate={loadPlatforms} />}
      </div>
    </div>
  );
}

function Nav(props: { tab: Tab; onChange: (t: Tab) => void }) {
  const items: Array<{ key: Tab; label: string }> = [
    { key: "single", label: "单图" },
    { key: "batch", label: "批量" },
    { key: "jobs", label: "异步任务" },
    { key: "history", label: "历史" },
    { key: "stats", label: "统计" },
    { key: "admin", label: "管理" }
  ];
  return (
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
      {items.map((it) => (
        <button
          key={it.key}
          onClick={() => props.onChange(it.key)}
          style={{
            padding: "8px 10px",
            borderRadius: 8,
            border: "1px solid #ddd",
            background: props.tab === it.key ? "#111" : "#fff",
            color: props.tab === it.key ? "#fff" : "#111",
            cursor: "pointer"
          }}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}

function SingleOcr(props: { provider?: string }) {
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<OcrResult | null>(null);
  const [err, setErr] = useState<string>("");
  const [busy, setBusy] = useState(false);

  async function run() {
    if (!file) return;
    setErr("");
    setBusy(true);
    try {
      // Pass provider if selected
      const res = await ocrImage(file, props.provider);
      setResult(res);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
      <Panel title="上传图片">
        <input type="file" accept="image/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        <div style={{ marginTop: 12 }}>
          <button onClick={run} disabled={!file || busy}>
            识别
          </button>
        </div>
        {err && <div style={{ marginTop: 12, color: "#b00020" }}>{err}</div>}
      </Panel>
      <Panel title="识别结果">
        <pre style={{ whiteSpace: "pre-wrap" }}>{result ? JSON.stringify(result, null, 2) : ""}</pre>
      </Panel>
    </div>
  );
}

function BatchOcr(props: { provider?: string }) {
  const [files, setFiles] = useState<File[]>([]);
  const [results, setResults] = useState<OcrResult[] | null>(null);
  const [err, setErr] = useState<string>("");
  const [busy, setBusy] = useState(false);

  async function run() {
    if (files.length === 0) return;
    setErr("");
    setBusy(true);
    try {
      const res = await ocrImages(files, props.provider);
      setResults(res.results);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
      <Panel title="批量上传">
        <input
          type="file"
          multiple
          accept="image/*"
          onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
        />
        <div style={{ marginTop: 12 }}>
          <button onClick={run} disabled={files.length === 0 || busy}>
            识别
          </button>
        </div>
        {err && <div style={{ marginTop: 12, color: "#b00020" }}>{err}</div>}
      </Panel>
      <Panel title="结果">
        <pre style={{ whiteSpace: "pre-wrap" }}>
          {results ? JSON.stringify(results, null, 2) : ""}
        </pre>
      </Panel>
    </div>
  );
}

function Jobs(props: { provider?: string }) {
  const [file, setFile] = useState<File | null>(null);
  const [jobId, setJobId] = useState<string>("");
  const [status, setStatus] = useState<string>("");
  const [result, setResult] = useState<OcrResult | null>(null);
  const [err, setErr] = useState<string>("");

  async function submit() {
    if (!file) return;
    setErr("");
    try {
      const res = await submitJob(file, props.provider);
      setJobId(res.jobId);
      setStatus(res.status);
      setResult(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }

  async function refresh() {
    if (!jobId) return;
    setErr("");
    try {
      const j = await getJob(jobId);
      setStatus(j.status);
      if (j.status === "succeeded") {
        const r = await getJobResult(jobId);
        setResult(r);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
      <Panel title="提交任务">
        <input type="file" accept="image/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        <div style={{ marginTop: 12, display: "flex", gap: 8 }}>
          <button onClick={submit} disabled={!file}>
            提交
          </button>
          <button onClick={refresh} disabled={!jobId}>
            刷新状态
          </button>
        </div>
        <div style={{ marginTop: 12 }}>
          <div>jobId: {jobId}</div>
          <div>status: {status}</div>
        </div>
        {err && <div style={{ marginTop: 12, color: "#b00020" }}>{err}</div>}
      </Panel>
      <Panel title="任务结果">
        <pre style={{ whiteSpace: "pre-wrap" }}>{result ? JSON.stringify(result, null, 2) : ""}</pre>
      </Panel>
    </div>
  );
}

function History() {
  const [limit, setLimit] = useState(50);
  const [rows, setRows] = useState<any[]>([]);
  const [err, setErr] = useState("");

  async function load() {
    setErr("");
    try {
      const data = await getUsageLogs(limit);
      setRows(data);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }

  useEffect(() => {
    load().catch(() => undefined);
  }, []);

  return (
    <Panel title="调用历史">
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <label>
          条数{" "}
          <input
            type="number"
            value={limit}
            onChange={(e) => setLimit(Number(e.target.value))}
            style={{ width: 100 }}
          />
        </label>
        <button onClick={load}>刷新</button>
      </div>
      {err && <div style={{ marginTop: 12, color: "#b00020" }}>{err}</div>}
      <pre style={{ whiteSpace: "pre-wrap" }}>{JSON.stringify(rows, null, 2)}</pre>
    </Panel>
  );
}

function Stats() {
  const [rows, setRows] = useState<any[]>([]);
  const [err, setErr] = useState("");

  async function load() {
    setErr("");
    try {
      const data = await getUsageCounters();
      setRows(data);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }

  useEffect(() => {
    load().catch(() => undefined);
  }, []);

  const summary = useMemo(() => {
    const byProvider = new Map<string, number>();
    for (const r of rows) {
      const key = `${r.provider_code}/${r.period_type}/${r.period_key}`;
      byProvider.set(key, (byProvider.get(key) ?? 0) + Number(r.used_count ?? 0));
    }
    return Array.from(byProvider.entries()).sort((a, b) => b[1] - a[1]);
  }, [rows]);

  return (
    <Panel title="额度/用量统计">
      <button onClick={load}>刷新</button>
      {err && <div style={{ marginTop: 12, color: "#b00020" }}>{err}</div>}
      <pre style={{ whiteSpace: "pre-wrap" }}>{JSON.stringify(summary, null, 2)}</pre>
    </Panel>
  );
}

function Admin(props: { onPlatformUpdate?: () => void }) {
  const [msg, setMsg] = useState("");
  const [platforms, setPlatforms] = useState<any[]>([]);
  const [editId, setEditId] = useState<number | null>(null);
  const [formData, setFormData] = useState<Record<string, string>>({});

  async function init() {
    try {
      await initAdmin();
      setMsg("初始化成功！");
      // 增加延时以确保后端数据写入完成
      setTimeout(() => loadPlatforms(), 500);
    } catch (e) {
      setMsg("初始化失败: " + String(e));
    }
  }

  async function loadPlatforms() {
    try {
      const list = await listPlatforms();
      setPlatforms(list);
      if (props.onPlatformUpdate) props.onPlatformUpdate();
    } catch (e) {
      console.error(e);
    }
  }

  async function save() {
    if (editId === null) return;
    try {
      await savePlatformCredentials(editId, formData);
      setMsg("凭证保存成功！");
      setEditId(null);
      loadPlatforms();
    } catch (e) {
      setMsg("保存失败: " + String(e));
    }
  }

  useEffect(() => {
    loadPlatforms().catch(() => undefined);
  }, []);

  const currentPlatform = useMemo(() => platforms.find(p => p.id === editId), [platforms, editId]);
  
  const formFields = useMemo(() => {
    if (!currentPlatform) return [];
    const code = currentPlatform.provider_code;
    if (code === "baidu") return ["apiKey", "secretKey"];
    if (code === "tencent") return ["secretId", "secretKey", "region"];
    if (code === "azure") return ["endpoint", "apiKey"];
    if (code === "ocrspace") return ["apiKey"];
    if (code === "aliyun") return ["accessKeyId", "accessKeySecret", "region"];
    if (code === "huawei") return ["ak", "sk", "region"];
    if (code === "jdcloud") return ["accessKey", "secretKey", "region"];
    if (code === "aws_textract") return ["accessKeyId", "secretAccessKey", "region", "sessionToken"];
    return ["apiKey", "secretKey"]; // default
  }, [currentPlatform]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <Panel title="系统管理">
        <p>首次运行请点击下方按钮初始化数据库：</p>
        <button onClick={init} style={{ padding: "8px 16px", background: "#0052cc", color: "#fff", border: "none", borderRadius: 4, cursor: "pointer" }}>
          初始化数据库
        </button>
        {msg && <div style={{ marginTop: 12, fontWeight: "bold" }}>{msg}</div>}
      </Panel>

      <Panel title="平台配置">
        <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
          <button onClick={loadPlatforms}>刷新列表</button>
        </div>
        {platforms.length === 0 ? (
          <div style={{ padding: 20, textAlign: "center", color: "#666", border: "1px dashed #ccc" }}>
            暂无平台数据。请先点击上方的“初始化数据库”按钮。
          </div>
        ) : (
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr style={{ textAlign: "left", background: "#f4f5f7" }}>
                <th style={{ padding: 8 }}>ID</th>
                <th style={{ padding: 8 }}>代码 (Code)</th>
                <th style={{ padding: 8 }}>名称</th>
                <th style={{ padding: 8 }}>状态</th>
                <th style={{ padding: 8 }}>操作</th>
              </tr>
            </thead>
            <tbody>
              {platforms.map((p) => (
                <tr key={p.id} style={{ borderBottom: "1px solid #ddd" }}>
                  <td style={{ padding: 8 }}>{p.id}</td>
                  <td style={{ padding: 8 }}>{p.provider_code}</td>
                  <td style={{ padding: 8 }}>{p.name}</td>
                  <td style={{ padding: 8 }}>{p.enabled ? "启用" : "禁用"}</td>
                  <td style={{ padding: 8 }}>
                    <button
                      style={{ padding: "4px 8px", cursor: "pointer" }}
                      onClick={async () => {
                        setEditId(p.id);
                        try {
                          const res = await fetch(`${import.meta.env.VITE_API_BASE_URL || "http://localhost:7000"}/platforms/${p.id}/credentials`);
                          const data = await res.json();
                          if (data.credentials) {
                            setFormData(data.credentials);
                          } else {
                            const initialData: Record<string, string> = {};
                            const fields = p.provider_code === "baidu" ? ["apiKey", "secretKey"] :
                                          p.provider_code === "tencent" ? ["secretId", "secretKey", "region"] :
                                          p.provider_code === "azure" ? ["endpoint", "apiKey"] :
                                          p.provider_code === "ocrspace" ? ["apiKey"] :
                                          p.provider_code === "aliyun" ? ["accessKeyId", "accessKeySecret", "region"] :
                                          p.provider_code === "huawei" ? ["ak", "sk", "region"] :
                                          p.provider_code === "jdcloud" ? ["accessKey", "secretKey", "region"] :
                                          p.provider_code === "aws_textract" ? ["accessKeyId", "secretAccessKey", "region", "sessionToken"] :
                                          ["apiKey"];
                            fields.forEach(f => initialData[f] = "");
                            setFormData(initialData);
                          }
                        } catch (e) {
                          console.error("加载凭证失败", e);
                        }
                      }}
                    >
                      配置凭证
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
 
        {editId && (
          <div style={{ marginTop: 16, padding: 16, border: "2px solid #0052cc", borderRadius: 8, background: "#f9f9f9" }}>
            <h3 style={{ marginTop: 0 }}>配置 {currentPlatform?.name} 凭证</h3>
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {formFields.map(field => (
                <div key={field} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <label style={{ fontWeight: "bold", textTransform: "capitalize" }}>{field}:</label>
                  <input
                    type="text"
                    value={formData[field] || ""}
                    onChange={(e) => setFormData({ ...formData, [field]: e.target.value })}
                    style={{ padding: 8, borderRadius: 4, border: "1px solid #ccc" }}
                    placeholder={`请输入 ${field}`}
                  />
                </div>
              ))}
            </div>
            <div style={{ marginTop: 16, display: "flex", gap: 8 }}>
              <button 
                onClick={save} 
                style={{ padding: "8px 16px", background: "#0052cc", color: "#fff", border: "none", borderRadius: 4, cursor: "pointer" }}
              >
                保存凭证
              </button>
              <button 
                onClick={() => setEditId(null)} 
                style={{ padding: "8px 16px", background: "#eee", border: "1px solid #ccc", borderRadius: 4, cursor: "pointer" }}
              >
                取消
              </button>
            </div>
          </div>
        )}
      </Panel>
    </div>
  );
}

function Panel(props: { title: string; children: React.ReactNode }) {
  return (
    <div style={{ border: "1px solid #ddd", borderRadius: 10, padding: 12 }}>
      <h2 style={{ marginTop: 0 }}>{props.title}</h2>
      {props.children}
    </div>
  );
}

