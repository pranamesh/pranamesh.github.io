"use strict";
(() => {
  const $ = id => document.getElementById(id);
  const library = document.body.dataset.view === "library";
  const search = $("search"), category = $("category"), results = $("results"), count = $("result-count");
  const localPreview = $("local-preview");
  const query = new URLSearchParams(location.search);
  let lectures = [], categories = [];
  let loaded = false;

  // CSV parser: handles Excel UTF-8 BOM, CRLF, quoted commas, escaped quotes,
  // and quoted multiline cells. No third-party dependencies.
  function parseCSV(raw) {
    const source = raw.replace(/^\uFEFF/, "");
    const rows = []; let row = [], field = "", quoted = false;
    for (let p = 0; p < source.length; p++) {
      const c = source[p], next = source[p+1];
      if (quoted) {
        if (c === '"' && next === '"') { field += '"'; p++; }
        else if (c === '"') quoted = false;
        else field += c;
      } else if (c === '"' && field === "") {
        quoted = true;
      } else if (c === ",") {
        row.push(field); field = "";
      } else if (c === "\n" || c === "\r") {
        row.push(field); rows.push(row); row = []; field = "";
        if (c === "\r" && next === "\n") p++;
      } else field += c;
    }
    if (quoted) throw new Error("Unclosed quoted cell in resources.csv.");
    if (field || row.length) { row.push(field); rows.push(row); }
    const headers = (rows.shift() || []).map(s => s.trim().toLowerCase());
    if (!headers.includes("lecture") || !headers.includes("lecture_title") || !headers.includes("visualization_title")) {
      throw new Error("The CSV column headers are missing or incorrect. Please use the supplied resources.csv.");
    }
    return rows.filter(r => r.some(c => c.trim())).map(r => Object.fromEntries(headers.map((h,i) => [h,(r[i] || "").trim()])));
  }

  function resolveResource(value, folder) {
    if (!value) return "";
    const str = value.trim().replace(/\\/g,"/");
    if (/^https?:\/\//i.test(str)) {
      try { return new URL(str).href; } catch (_) { return ""; }
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(str) || str.startsWith("//") || str.startsWith("/") || str.split("/").includes("..")) return "";
    // Local values may be filenames, paths inside the relevant folder, or
    // folder-prefixed paths (e.g. animations/conics/index.html).
    const local = str.startsWith(folder + "/") ? str : folder + "/" + str.replace(/^\.\//,"");
    try {
      return new URL(local.split("/").map(encodeURIComponent).join("/"), location.href).href;
    } catch (_) { return ""; }
  }

  function readCatalog(raw) {
    const rows = parseCSV(raw), map = new Map();
    const key = r => /^\d+$/.test(r.lecture) ? Number(r.lecture) : NaN;
    // Read lecture-level information first so animation rows may appear anywhere.
    for (const r of rows) {
      const n = key(r);
      if (!Number.isInteger(n) || n < 1 || !r.lecture_title) continue;
      if (!map.has(n)) map.set(n,{number:n,title:r.lecture_title,category:r.category || "Other",ppt:"",pdf:"",keywords:"",animations:[]});
      const lec = map.get(n);
      if (r.ppt) lec.ppt = resolveResource(r.ppt,"slides");
      if (r.pdf) lec.pdf = resolveResource(r.pdf,"slides");
      if (!r.visualization_title && r.keywords) lec.keywords += " " + r.keywords;
    }
    for (const r of rows) {
      const lec = map.get(key(r)); if (!lec) continue;
      if (r.ppt) lec.ppt = resolveResource(r.ppt,"slides");
      if (r.pdf) lec.pdf = resolveResource(r.pdf,"slides");
      const href = resolveResource(r.animation_file,"animations");
      if (r.visualization_title && href) {
        lec.animations.push({title:r.visualization_title,href,thumbnail:resolveResource(r.thumbnail,"thumbnails"),keywords:r.keywords || "",description:r.description || "",category:r.category || lec.category});
      }
    }
    lectures = [...map.values()].sort((a,b)=>a.number-b.number);
    if (!lectures.length) throw new Error("No valid lectures were found in resources.csv.");
    categories = [...new Set(lectures.flatMap(l => [l.category,...l.animations.map(a=>a.category)]))];
    category.replaceChildren(new Option("All topics",""), ...categories.map(c=>new Option(c,c)));
    search.value = query.get("q") || "";
    if (categories.includes(query.get("topic"))) category.value = query.get("topic");
    loaded = true; localPreview.hidden = true; render();
  }

  function el(tag, className, content) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (content !== undefined) node.textContent = content;
    return node;
  }
  const normal = s => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim();
  function matches(words, values) {
    const hay = normal(values.join(" "));
    return words.every(w=>hay.includes(w));
  }
  const numstr = n => String(n).padStart(2,"0");
  const lectureValues = l => [l.title,l.category,l.keywords,"lecture " + l.number,"lecture " + numstr(l.number)];
  const animationValues = (a,l) => [...lectureValues(l),a.title,a.category,a.description,a.keywords];

  function externalLink(label, href, cls) {
    const a = el("a",cls,label); a.href = href; a.target = "_blank"; a.rel = "noopener noreferrer";
    return a;
  }

  function showEmpty(title,message) {
    const empty = el("div","empty"); empty.append(el("h3","",title),el("p","",message));results.replaceChildren(empty);
  }

  function refreshLinks() {
    const p = new URLSearchParams();
    if (search.value.trim()) p.set("q",search.value.trim());
    if (category.value) p.set("topic",category.value);
    const suffix = p.size ? "?" + p.toString() : "";
    $("lectures-link").href = "index.html"+suffix;
    $("library-link").href = "visualizations.html"+suffix;
    $("switch-link").href = (library ? "index.html" : "visualizations.html")+suffix;
    // Keep filter state on refresh and when navigating with the browser back button.
    try { history.replaceState(null,"",location.pathname+suffix); } catch (_) {}
  }

  function renderLectures(words,topic) {
    const filtered = [];
    for (const l of lectures) {
      const lectureMatch = matches(words,lectureValues(l));
      const topicMatch = !topic || l.category === topic;
      const animations = l.animations.filter(a => (!topic || topicMatch || a.category === topic) && (lectureMatch || matches(words,animationValues(a,l))));
      if ((topicMatch && lectureMatch) || animations.length) filtered.push({lecture:l,animations});
    }
    count.textContent = filtered.length + " of " + lectures.length + " lectures";
    if (!filtered.length) { showEmpty("No matching lectures","Try another search term or clear the topic filter."); return; }
    const table = el("table","lecture-table"); table.setAttribute("aria-label","Lecture materials by lecture number");
    const cols = el("colgroup"); for (const c of ["number","title","slides","visualizations"]) cols.append(el("col",c)); table.append(cols);
    const head = el("thead"), headerRow = el("tr"); for (const s of ["Lecture","Lecture title","Slides","Interactive visualizations"]) { const th=el("th","",s);th.scope="col";headerRow.append(th); } head.append(headerRow);table.append(head);
    const tbody = el("tbody"); let currentCategory = "";
    for (const {lecture:l,animations} of filtered) {
      if (l.category !== currentCategory) {
        currentCategory = l.category; const group = el("tr","group");const th = el("th","",currentCategory);th.colSpan=4;group.append(th);tbody.append(group);
      }
      const tr = el("tr","lecture-row");
      tr.append(el("td","",numstr(l.number)),el("td","lecture-title",l.title));
      const slideCell = el("td");slideCell.dataset.label="Slides";
      if (l.ppt) slideCell.append(externalLink("PPT",l.ppt,"resource-link"));
      if (l.pdf) slideCell.append(externalLink("PDF",l.pdf,"resource-link"));
      if (!l.ppt && !l.pdf) slideCell.append(el("span","pending","Not yet uploaded"));
      const visCell=el("td");visCell.dataset.label="Interactive visualizations";
      if (animations.length) {
        const list=el("ul","animation-links");
        for (const a of animations) {
          const li=el("li");li.append(externalLink(a.title+" ↗",a.href));list.append(li);
        }
        const details = el("details");
        const label = animations.length === 1 ? "1 visualization" : animations.length + " visualizations";
        details.append(el("summary","animation-toggle",label),list);
        visCell.append(details);
      }
      tr.append(slideCell,visCell);tbody.append(tr);
    }
    table.append(tbody);results.replaceChildren(table);
  }

  function renderLibrary(words,topic) {
    const all = lectures.flatMap(l=>l.animations.map(a=>({animation:a,lecture:l})));
    const filtered = all.filter(({animation:a,lecture:l})=>(!topic || a.category===topic || l.category===topic) && matches(words,animationValues(a,l)));
    count.textContent = filtered.length + " of " + all.length + " visualizations";
    if (!all.length) { showEmpty("Visualizations will appear here","Interactive demonstrations will be added as course resources become available. The lecture schedule is available under Lecture Materials.");return; }
    if (!filtered.length) { showEmpty("No matching visualizations","Try searching by another title or keyword, or clear the topic filter.");return; }
    const grid=el("div","library-grid");
    for (const {animation:a,lecture:l} of filtered) {
      const card=el("article","visual-card");
      const thumb=externalLink("",a.href,"thumbnail-link");thumb.setAttribute("aria-label","Open "+a.title+" in a new tab");
      const fallback=()=>{const wrap=el("div","thumbnail-fallback");wrap.append(el("span","","Interactive HTML ↗"));thumb.replaceChildren(wrap);};
      if(a.thumbnail){
        const img=el("img");img.src=a.thumbnail;img.alt="";img.loading="lazy";img.addEventListener("error",fallback,{once:true});thumb.append(img);
      } else fallback();
      const body=el("div","card-body");body.append(el("div","card-category",a.category+" · Lecture "+numstr(l.number)));
      body.append(el("h3","card-title",a.title));
      if (a.description) body.append(el("p","card-description",a.description));
      body.append(externalLink("Open visualization ↗",a.href,"card-footer"));
      card.append(thumb,body);grid.append(card);
    }
    results.replaceChildren(grid);
  }

  function render() {
    if (!loaded) return;
    const words=normal(search.value).split(" ").filter(Boolean), topic=category.value;
    refreshLinks();$("reset").disabled=!search.value && !topic;
    if (library) renderLibrary(words,topic); else renderLectures(words,topic);
    results.setAttribute("aria-busy","false");
  }
  search.addEventListener("input",render); category.addEventListener("change",render);
  $("reset").addEventListener("click",()=>{search.value="";category.value="";render();search.focus();});
  $("local-csv").addEventListener("change",async e=>{
    const file=e.target.files[0]; if (!file) return;
    try { readCatalog(await file.text()); }
    catch (error) {count.textContent="Unable to load CSV";showEmpty("Check the resource file",error.message);}
  });
  if (location.protocol === "file:") {
    count.textContent="Local preview";localPreview.hidden=false;results.setAttribute("aria-busy","false");
    showEmpty("Open the resource list","Choose the supplied resources.csv file below, or upload the folder to GitHub Pages.");
  } else {
    fetch("resources.csv",{cache:"no-cache"}).then(r=>{if(!r.ok)throw new Error("resources.csv could not be found (HTTP "+r.status+").");return r.text();}).then(readCatalog).catch(error=>{
      count.textContent="Unable to load course resources";results.setAttribute("aria-busy","false");
      showEmpty("Course resources unavailable",error.message+" Please check that all preview files were uploaded together.");localPreview.hidden=false;
    });
  }
})();
