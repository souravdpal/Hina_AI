"""Interactive in-chat visuals, charts, diagrams, and JSX exercises for Dione."""

import html as html_lib
import json
from gui import html, jsx, progress


def show_html(document: str, title: str = "Visual explanation", height: int = 460) -> dict:
    """Show a complete interactive HTML/SVG/JS visual in a sandboxed in-chat preview."""
    if not isinstance(document, str) or not document.strip():
        return {"error": "document must contain a complete HTML visual."}
    progress("Rendering interactive visual...")
    html(document, title=title, height=height)
    return {"status": "shown", "title": title, "height": height}


def show_chart(
    title: str,
    labels: list[str],
    values: list[float],
    chart_type: str = "bar",
    x_label: str = "",
    y_label: str = "",
    subtitle: str = "",
) -> dict:
    """Render an interactive chart/graph with Bar/Line/Area/Donut toggles, hover tooltips, and a point scroller."""
    if not isinstance(labels, list) or not isinstance(values, list) or not labels or len(labels) != len(values):
        return {"error": "labels and values must be non-empty lists of equal length."}
    if len(labels) > 48:
        labels = labels[:48]
        values = values[:48]

    clean_labels = [str(item)[:48] for item in labels]
    clean_values: list[float] = []
    for val in values:
        try:
            num = float(val)
        except (TypeError, ValueError):
            return {"error": "All chart values must be numeric."}
        clean_values.append(num)

    import math
    if any(not math.isfinite(v) for v in clean_values):
        return {"error": "Chart values must be finite numbers."}
    total_val = sum(clean_values)
    max_val = max(clean_values)
    is_part_to_whole = (
        all(v >= 0 for v in clean_values)
        and total_val > 0
        and (
            (95.0 <= total_val <= 105.0)
            or ("%" not in str(y_label or "") and "%" not in str(subtitle or "") and max_val > 100.0)
        )
    )
    mode = chart_type.strip().lower() if isinstance(chart_type, str) else "bar"
    if mode not in {"bar", "line", "area", "donut"}:
        mode = "bar"
    if mode == "donut" and not is_part_to_whole:
        mode = "bar"
        note = "Bar chart used: values are non-additive / multi-select"
        subtitle = f"{subtitle} · {note}".strip(" ·") if subtitle else note

    safe_title = html_lib.escape(str(title or "Interactive Chart"))
    safe_sub = html_lib.escape(str(subtitle or ""))
    payload_json = json.dumps(
        {
            "title": str(title or "Interactive Chart"),
            "chartType": mode,
            "labels": clean_labels,
            "values": clean_values,
            "xLabel": str(x_label or ""),
            "yLabel": str(y_label or ""),
        },
        ensure_ascii=False,
    )

    doc = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>{safe_title}</title>
<style>
  :root {{
    color-scheme: dark;
    --bg: #09090b;
    --panel: #111116;
    --border: rgba(255,255,255,0.09);
    --text: #f4f4f5;
    --muted: #a1a1aa;
    --accent: #8b5cf6;
    --accent2: #38bdf8;
  }}
  body {{
    margin: 0;
    padding: 16px;
    background: var(--bg);
    color: var(--text);
    font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  }}
  .wrap {{
    background: linear-gradient(180deg, rgba(139,92,246,0.06), rgba(9,9,11,0) 140px), var(--panel);
    border: 1px solid var(--border);
    border-radius: 16px;
    padding: 16px;
  }}
  .top {{
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 14px;
  }}
  h1 {{ margin: 0; font-size: 16px; font-weight: 700; letter-spacing: -0.01em; }}
  .sub {{ margin: 3px 0 0; font-size: 12px; color: var(--muted); }}
  .tabs {{
    display: inline-flex;
    gap: 4px;
    padding: 3px;
    border-radius: 10px;
    background: rgba(255,255,255,0.04);
    border: 1px solid var(--border);
  }}
  .tab {{
    border: 0;
    background: transparent;
    color: var(--muted);
    font-size: 11px;
    font-weight: 600;
    padding: 5px 10px;
    border-radius: 7px;
    cursor: pointer;
    transition: all 0.15s ease;
  }}
  .tab:hover {{ color: var(--text); }}
  .tab.active {{
    background: var(--accent);
    color: #fff;
    box-shadow: 0 2px 10px rgba(139,92,246,0.35);
  }}
  .stats {{
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(110px, 1fr));
    gap: 8px;
    margin-bottom: 14px;
  }}
  .stat {{
    background: rgba(255,255,255,0.03);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 8px 10px;
  }}
  .stat-k {{ font-size: 10px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); }}
  .stat-v {{ margin-top: 2px; font-size: 14px; font-weight: 700; font-variant-numeric: tabular-nums; }}
  .chart-scroll {{
    position: relative;
    overflow-x: auto;
    border-radius: 12px;
    background: rgba(0,0,0,0.22);
    border: 1px solid rgba(255,255,255,0.05);
    padding: 10px 8px 6px;
  }}
  svg {{ display: block; width: 100%; height: auto; }}
  .controls {{
    margin-top: 12px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    padding: 10px 12px;
    border-radius: 12px;
    background: rgba(255,255,255,0.03);
    border: 1px solid var(--border);
  }}
  .controls label {{ font-size: 11px; font-weight: 600; color: var(--muted); white-space: nowrap; }}
  .controls input[type="range"] {{ flex: 1; min-width: 140px; accent-color: var(--accent); cursor: pointer; }}
  .focus-pill {{
    font-size: 12px;
    font-weight: 600;
    color: #ddd6fe;
    background: rgba(139,92,246,0.18);
    border: 1px solid rgba(139,92,246,0.35);
    padding: 4px 10px;
    border-radius: 999px;
    font-variant-numeric: tabular-nums;
  }}
  .tooltip {{
    position: fixed;
    pointer-events: none;
    z-index: 20;
    background: rgba(17,17,22,0.95);
    border: 1px solid rgba(139,92,246,0.45);
    color: #fff;
    padding: 6px 10px;
    border-radius: 9px;
    font-size: 11px;
    box-shadow: 0 8px 24px rgba(0,0,0,0.45);
    opacity: 0;
    transition: opacity 0.1s ease;
  }}
</style>
</head>
<body>
<div class="wrap">
  <div class="top">
    <div>
      <h1>{safe_title}</h1>
      {f'<p class="sub">{safe_sub}</p>' if safe_sub else ''}
    </div>
    <div class="tabs" role="tablist">
      <button class="tab" data-type="bar">Bar</button>
      <button class="tab" data-type="line">Line</button>
      <button class="tab" data-type="area">Area</button>
      <button class="tab" data-type="donut">Donut</button>
    </div>
  </div>
  <div class="stats" id="stats"></div>
  <div class="chart-scroll" id="chart-scroll"></div>
  <div class="controls">
    <label for="scrubber">Inspect Point:</label>
    <input id="scrubber" type="range" min="0" max="{max(0, len(clean_labels) - 1)}" step="1" value="0" />
    <span class="focus-pill" id="focus-pill"></span>
  </div>
</div>
<div class="tooltip" id="tooltip"></div>
<script>
(function() {{
  const data = {payload_json};
  let mode = data.chartType || "bar";
  let activeIdx = 0;

  const statsEl = document.getElementById("stats");
  const chartScroll = document.getElementById("chart-scroll");
  const scrubber = document.getElementById("scrubber");
  const focusPill = document.getElementById("focus-pill");
  const tooltip = document.getElementById("tooltip");
  const tabs = Array.from(document.querySelectorAll(".tab"));

  const fmt = (n) => Number(n).toLocaleString(undefined, {{ maximumFractionDigits: 3 }});
  const total = data.values.reduce((a, b) => a + b, 0);
  const minV = Math.min(...data.values);
  const maxV = Math.max(...data.values);
  const avgV = total / (data.values.length || 1);

  statsEl.innerHTML = [
    ["Selected", fmt(data.values[activeIdx])],
    ["Average", fmt(avgV)],
    ["Min / Max", fmt(minV) + " / " + fmt(maxV)],
    ["Total", fmt(total)],
  ].map(([k, v], i) => '<div class="stat"><div class="stat-k">' + k + '</div><div class="stat-v" id="stat-' + i + '">' + v + '</div></div>').join("");

  function updateFocusUI() {{
    const lbl = data.labels[activeIdx] || "";
    const val = data.values[activeIdx];
    focusPill.textContent = lbl + ": " + fmt(val);
    const s0 = document.getElementById("stat-0");
    if (s0) s0.textContent = fmt(val);
    scrubber.value = String(activeIdx);
  }}

  function showTip(evt, lbl, val) {{
    tooltip.innerHTML = "<strong>" + lbl.replace(/</g, "&lt;") + "</strong><br/>" + fmt(val);
    tooltip.style.opacity = "1";
    tooltip.style.left = Math.min(window.innerWidth - 130, evt.clientX + 12) + "px";
    tooltip.style.top = Math.max(8, evt.clientY - 38) + "px";
  }}
  function hideTip() {{ tooltip.style.opacity = "0"; }}

  function render() {{
    tabs.forEach((btn) => btn.classList.toggle("active", btn.dataset.type === mode));
    updateFocusUI();

    if (mode === "donut") {{
      const posValues = data.values.map((v) => Math.max(0, v));
      const sum = posValues.reduce((a, b) => a + b, 0) || 1;
      const palette = ["#8b5cf6", "#38bdf8", "#10b981", "#f59e0b", "#ec4899", "#6366f1", "#14b8a6", "#f97316"];
      const cx = 170, cy = 140, r = 95, ir = 55;
      let start = -Math.PI / 2;
      let paths = "";
      let legend = "";
      data.labels.forEach((lbl, i) => {{
        const frac = posValues[i] / sum;
        const end = start + frac * Math.PI * 2;
        const large = end - start > Math.PI ? 1 : 0;
        const x1 = cx + r * Math.cos(start), y1 = cy + r * Math.sin(start);
        const x2 = cx + r * Math.cos(end), y2 = cy + r * Math.sin(end);
        const x3 = cx + ir * Math.cos(end), y3 = cy + ir * Math.sin(end);
        const x4 = cx + ir * Math.cos(start), y4 = cy + ir * Math.sin(start);
        const color = palette[i % palette.length];
        const isSel = i === activeIdx;
        const scale = isSel ? "transform:scale(1.04);transform-origin:" + cx + "px " + cy + "px;" : "";
        paths += '<path data-i="' + i + '" style="cursor:pointer;transition:transform 0.15s;' + scale + '" d="M' + x1 + ',' + y1 + ' A' + r + ',' + r + ' 0 ' + large + ',1 ' + x2 + ',' + y2 + ' L' + x3 + ',' + y3 + ' A' + ir + ',' + ir + ' 0 ' + large + ',0 ' + x4 + ',' + y4 + ' Z" fill="' + color + '" opacity="' + (isSel ? "1" : "0.8") + '"></path>';
        legend += '<div data-i="' + i + '" style="display:flex;align-items:center;gap:8px;padding:5px 8px;border-radius:8px;cursor:pointer;background:' + (isSel ? "rgba(139,92,246,0.18)" : "transparent") + '"><span style="width:10px;height:10px;border-radius:3px;background:' + color + ';flex-shrink:0"></span><span style="font-size:12px;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + lbl.replace(/</g, "&lt;") + '</span><span style="font-size:11px;color:#a1a1aa;font-variant-numeric:tabular-nums">' + Math.round(frac * 100) + '%</span></div>';
        start = end;
      }});
      chartScroll.innerHTML = '<div style="display:grid;grid-template-columns:minmax(220px,340px) minmax(180px,1fr);align-items:center;gap:12px"><svg viewBox="0 0 340 280">' + paths + '<text x="' + cx + '" y="' + (cy - 4) + '" text-anchor="middle" fill="#f4f4f5" font-size="15" font-weight="700">' + fmt(data.values[activeIdx]) + '</text><text x="' + cx + '" y="' + (cy + 14) + '" text-anchor="middle" fill="#a1a1aa" font-size="11">' + (data.labels[activeIdx] || "").slice(0, 14).replace(/</g, "&lt;") + '</text></svg><div style="max-height:250px;overflow-y:auto">' + legend + '</div></div>';
      chartScroll.querySelectorAll("[data-i]").forEach((el) => {{
        el.addEventListener("mouseenter", (e) => {{ const idx = Number(el.dataset.i); activeIdx = idx; showTip(e, data.labels[idx], data.values[idx]); render(); }});
        el.addEventListener("mouseleave", hideTip);
        el.addEventListener("click", () => {{ activeIdx = Number(el.dataset.i); render(); }});
      }});
      return;
    }}

    const count = data.labels.length;
    const width = count > 8 ? Math.max(620, count * 64) : 620;
    const height = 270;
    const left = 56, right = 20, top = 20, bottom = 56;
    const plotW = width - left - right;
    const plotH = height - top - bottom;
    const lo = Math.min(0, minV);
    const hi = Math.max(1, maxV);
    const span = hi - lo || 1;
    const yAt = (v) => top + ((hi - v) / span) * plotH;
    const zeroY = yAt(0);
    const slot = plotW / count;
    const pts = data.values.map((v, i) => ({{ x: left + slot * (i + 0.5), y: yAt(v), v, l: data.labels[i] }}));

    let grid = "";
    for (let t = 0; t <= 4; t++) {{
      const val = hi - (span * t) / 4;
      const yp = yAt(val);
      grid += '<line x1="' + left + '" x2="' + (width - right) + '" y1="' + yp + '" y2="' + yp + '" stroke="rgba(255,255,255,0.08)" stroke-dasharray="4 4" />';
      grid += '<text x="' + (left - 8) + '" y="' + (yp + 4) + '" text-anchor="end" fill="#71717a" font-size="10">' + fmt(val) + '</text>';
    }}

    let body = "";
    if (mode === "bar") {{
      const bw = Math.max(10, Math.min(48, slot * 0.6));
      pts.forEach((p, i) => {{
        const bt = Math.min(p.y, zeroY);
        const bh = Math.max(3, Math.abs(zeroY - p.y));
        const isSel = i === activeIdx;
        body += '<g data-i="' + i + '" style="cursor:pointer"><rect x="' + (left + slot * i) + '" y="' + top + '" width="' + slot + '" height="' + plotH + '" fill="transparent" />';
        body += '<rect x="' + (p.x - bw / 2) + '" y="' + bt + '" width="' + bw + '" height="' + bh + '" rx="6" fill="' + (isSel ? "#8b5cf6" : "#38bdf8") + '" opacity="' + (isSel ? "1" : "0.78") + '" />';
        body += '<text x="' + p.x + '" y="' + (height - bottom + 18) + '" text-anchor="middle" fill="' + (isSel ? "#ddd6fe" : "#a1a1aa") + '" font-size="10">' + (p.l.length > 10 ? p.l.slice(0, 9) + "…" : p.l).replace(/</g, "&lt;") + '</text></g>';
      }});
    }} else {{
      const d = pts.map((p, i) => (i === 0 ? "M" : "L") + p.x + "," + p.y).join(" ");
      if (mode === "area") {{
        body += '<path d="' + d + ' L' + pts[pts.length - 1].x + ',' + zeroY + ' L' + pts[0].x + ',' + zeroY + ' Z" fill="url(#areaGrad)" />';
      }}
      body += '<path d="' + d + '" fill="none" stroke="#8b5cf6" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />';
      pts.forEach((p, i) => {{
        const isSel = i === activeIdx;
        body += '<g data-i="' + i + '" style="cursor:pointer"><rect x="' + (left + slot * i) + '" y="' + top + '" width="' + slot + '" height="' + plotH + '" fill="transparent" />';
        if (isSel) body += '<line x1="' + p.x + '" x2="' + p.x + '" y1="' + top + '" y2="' + (height - bottom) + '" stroke="rgba(139,92,246,0.45)" stroke-dasharray="3 3" />';
        body += '<circle cx="' + p.x + '" cy="' + p.y + '" r="' + (isSel ? 7 : 4.5) + '" fill="' + (isSel ? "#8b5cf6" : "#38bdf8") + '" stroke="#09090b" stroke-width="2" />';
        body += '<text x="' + p.x + '" y="' + (height - bottom + 18) + '" text-anchor="middle" fill="' + (isSel ? "#ddd6fe" : "#a1a1aa") + '" font-size="10">' + (p.l.length > 10 ? p.l.slice(0, 9) + "…" : p.l).replace(/</g, "&lt;") + '</text></g>';
      }});
    }}

    const axisLabels =
      (data.xLabel ? '<text x="' + (left + plotW / 2) + '" y="' + (height - 8) + '" text-anchor="middle" fill="#71717a" font-size="10">' + data.xLabel.replace(/</g, "&lt;") + '</text>' : "") +
      (data.yLabel ? '<text transform="translate(14 ' + (top + plotH / 2) + ') rotate(-90)" text-anchor="middle" fill="#71717a" font-size="10">' + data.yLabel.replace(/</g, "&lt;") + '</text>' : "");

    chartScroll.innerHTML = '<svg viewBox="0 0 ' + width + ' ' + height + '" style="min-width:' + width + 'px"><defs><linearGradient id="areaGrad" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="#8b5cf6" stop-opacity="0.45"/><stop offset="100%" stop-color="#8b5cf6" stop-opacity="0.02"/></linearGradient></defs>' + grid + body + axisLabels + '</svg>';
    chartScroll.querySelectorAll("[data-i]").forEach((el) => {{
      el.addEventListener("mouseenter", (e) => {{ const idx = Number(el.dataset.i); activeIdx = idx; showTip(e, data.labels[idx], data.values[idx]); render(); }});
      el.addEventListener("mousemove", (e) => {{ const idx = Number(el.dataset.i); showTip(e, data.labels[idx], data.values[idx]); }});
      el.addEventListener("mouseleave", hideTip);
      el.addEventListener("click", () => {{ activeIdx = Number(el.dataset.i); render(); }});
    }});
  }}

  tabs.forEach((btn) => btn.addEventListener("click", () => {{ mode = btn.dataset.type; render(); }}));
  scrubber.addEventListener("input", () => {{ activeIdx = Number(scrubber.value); render(); }});
  render();
}})();
</script>
</body>
</html>"""

    progress(f"Plotting {title}...")
    html(doc, title=str(title or "Interactive Chart"), height=480)
    return {"status": "shown", "title": title, "chart_type": mode, "points": len(clean_labels)}


def show_interactive(tree: dict, title: str = "A quick question") -> dict:
    """Ask the user with a safe interactive JSX card and return their response."""
    if not isinstance(tree, dict):
        return {"error": "tree must be a JSX-style element object."}
    progress("Preparing a quick interactive card...")
    answer = jsx(tree, title=title)
    return {"status": "answered", "title": title, "response": answer}
