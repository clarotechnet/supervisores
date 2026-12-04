// Mechanical port of the reviewed visual reference, not execution of uploaded HTML.
// Runtime datasets and personal mappings are deliberately excluded from the bundle.
import fs from "node:fs";
import crypto from "node:crypto";
import ts from "typescript";
import postcss from "postcss";
const path = process.argv[2];
if (!path) throw Error("Provide the reviewed HTML path.");
const html = fs.readFileSync(path, "utf8");
const hash = crypto.createHash("sha256").update(html).digest("hex");
const decode = (s) =>
  s.replace(
    /&(?:quot|#x27|#39|lt|gt|amp);/g,
    (e) =>
      ({ "&quot;": '"', "&#x27;": "'", "&#39;": "'", "&lt;": "<", "&gt;": ">", "&amp;": "&" })[e],
  );
const folder = "src/components/quality/reference";
fs.mkdirSync(folder, { recursive: true });
const plain = (s) => s.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, "");
const style = (s) =>
  [...plain(s).matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join("\n");
const body = (s) =>
  plain(s)
    .match(/<body[^>]*>([\s\S]*)<\/body>/)[1]
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/g, "");
const seedNames = {
  NAME_MAP: "{}",
  TECH_MAP: "{}",
  SUPERVISOR_MAP: "{...(window.parent.getSupervisorMap?.()||{})}",
  QQ_SOURCE_UPDATES: "[]",
  QQ_INITIAL_GZIP: '""',
  QQ_SEPTEMBER_AUDIT_B64: '""',
  QQ_NAME_UPDATES: "{}",
  SV_NAME_CORRECTIONS: "{}",
  TC_NAME_UPDATES: "{}",
  EMBEDDED_CSV_GZIP: '""',
};
const templates = [];
for (const [kind, id, name] of [
  ["qq", "frameQQ", "mountQQ"],
  ["tc", "frameTC", "mountTC"],
]) {
  const frame = decode(
    html.match(new RegExp(`<iframe id="${id}"[^>]*srcdoc="([\\s\\S]*?)"[^>]*>`))[1],
  );
  const scripts = [...frame.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  // The first QQ script is the obsolete embedded SheetJS library. Imports go
  // through the project's reviewed importer; all charts are original inline SVG.
  let code = scripts.slice(kind === "qq" ? 1 : 0).join("\n");
  const ast = ts.createSourceFile(
    "reference.js",
    code,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS,
  );
  const edits = [];
  for (const node of ast.statements) {
    if (ts.isVariableStatement(node))
      for (const d of node.declarationList.declarations) {
        const replacement = seedNames[d.name.getText(ast)];
        if (replacement !== undefined && d.initializer)
          edits.push([d.initializer.getStart(ast), d.initializer.end, replacement]);
      }
    if (
      ts.isExpressionStatement(node) &&
      node.getText(ast).startsWith("(async") &&
      /QQ_INITIAL_GZIP|embeddedText\(\)/.test(node.getText(ast))
    )
      edits.push([node.getStart(ast), node.end, ""]);
  }
  for (const [start, end, replacement] of edits.sort((a, b) => b[0] - a[0]))
    code = code.slice(0, start) + replacement + code.slice(end);
  code = code.replace(
    /if\(bytes\[0\]!==0x50\|\|bytes\[1\]!==0x4b\)\{[^\n]*\}/,
    "if(bytes[0]!==0x50||bytes[1]!==0x4b)throw Error('Selecione um XLSX válido.');",
  );
  // The source's downloadable September audit is a private embedded dataset,
  // not part of the renderer. Use the live system audit instead.
  code = code.replace(
    /^\s*\$\('catModalBody'\)\.insertAdjacentHTML\('beforeend',[^\n]*qqDownloadSeptemberAudit[^\n]*\n/gm,
    "",
  );
  code = code.replace(
    /^\s*\$\('qqDownloadSeptemberAudit'\)\.onclick=qqDownloadSeptemberAudit;\s*$/gm,
    "",
  );
  code = code.replace(
    /Fonte incorporada: <b>[^<]+<\/b> e planilhas importadas pelo painel QQ\./g,
    "Fonte: base de QQ publicada no sistema e atualizada pelas importações incrementais.",
  );
  if (/[A-Za-z0-9+/]{5000}/.test(code))
    throw Error("Unexpected embedded dataset remains in " + kind);
  // Both panels compare and group cities with the same view-only identity.
  const oldCityLabel = code.match(/^([ \t]*)function presentationCityLabel\(v\)\{[\s\S]*?^\1\}/m);
  if (!oldCityLabel) throw Error("Review the city label in the " + kind + " reference.");
  code = code.replace(
    oldCityLabel[0],
    kind === "qq"
      ? "function qqCityPass(r,key){return !key||qualityCityKey(recCity(r))===key;}"
      : "",
  );
  if (kind === "qq") {
    const adapt = (from, to) => {
      if (!code.includes(from)) throw Error("Review the QQ supervisor adapter before porting.");
      code = code.replace(from, to);
    };
    adapt(
      "[...new Set(RECS.map(r=>presentationCityLabel(recCity(r))).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'pt-BR'))",
      "qualityCityOptions(RECS.map(recCity))",
    );
    adapt(
      "if(S.city)S.city=presentationCityLabel(S.city); if(S.city&&!cities.includes(S.city))S.city='';",
      "if(S.city){const key=qualityCityKey(S.city);S.city=cities.find(c=>qualityCityKey(c)===key)||'';}",
    );
    adapt(
      "const cityBase=S.city?baseAll.filter(r=>presentationCityLabel(recCity(r))===S.city):baseAll;",
      "const cityKey=qualityCityKey(S.city),cityBase=cityKey?baseAll.filter(r=>qqCityPass(r,cityKey)):baseAll;",
    );
    adapt(
      "const focus=S.city?data.filter(r=>presentationCityLabel(recCity(r))===S.city):data;",
      "const cityKey=qualityCityKey(S.city),focus=cityKey?data.filter(r=>qqCityPass(r,cityKey)):data;",
    );
    adapt(
      "const cities=[...new Set(ctx.data.map(r=>presentationCityLabel(recCity(r))).filter(Boolean))].sort();",
      "const cities=qualityCityOptions(ctx.data.map(recCity)),cityKey=qualityCityKey(S.city);",
    );
    adapt(
      "data-gg-city=\"\" class=\"${!S.city?'on':''}\"",
      "data-gg-city=\"\" class=\"${!cityKey?'on':''}\"",
    );
    adapt(
      "data-gg-city=\"${qqEscape(c)}\" class=\"${S.city===c?'on':''}\"",
      "data-gg-city=\"${qqEscape(c)}\" class=\"${cityKey===qualityCityKey(c)?'on':''}\"",
    );
    adapt(
      "[...new Set(rows.map(r=>presentationCityLabel(recCity(r))).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'pt-BR'))",
      "qualityCityOptions(rows.map(recCity))",
    );
    adapt(
      "   if(slide.panel==='qq'&&(!slide.city||!fronts.some(([f])=>f===slide.front)||!periodRows().some(r=>presentationCityLabel(recCity(r))===slide.city)))return false;",
      "   const cityKey=qualityCityKey(slide.city);\n   if(slide.panel==='qq'&&(!cityKey||!fronts.some(([f])=>f===slide.front)||!periodRows().some(r=>qqCityPass(r,cityKey))))return false;",
    );
    adapt(
      "S.city=slide.panel==='general'?'':slide.city;",
      "S.city=slide.panel==='general'?'':presentationCityLabel(slide.city);",
    );
    adapt(
      "if(S.view==='logins')svReconcileSelection",
      "if(S.view==='logins'&&!presenting)svReconcileSelection",
    );
    adapt(
      "const base=S.view==='logins'?cityBase.filter",
      "const base=S.view==='logins'||presenting?cityBase.filter",
    );
    adapt(
      "&&['ND','PME','MIG','ME'].includes(r.gf||r.f));",
      "&&['ND','PME','MIG','ME'].includes(r.gf||r.f)&&(!presenting||svAllows(S.supervisors,r.lt)));",
    );
    adapt(
      "function qqGeneralContext(){",
      "function qqGeneralContext(){\n const presenting=document.body.classList.contains('presentation-mode');",
    );
    // Add interaction-only wrappers. Every visible SVG mark, value and formula
    // remains the source's own renderer; drilling uses its already filtered rows.
    for (const metric of ["Q", "B"])
      adapt(`const days${metric}=dk.map((d,i)=>({l:`, `const days${metric}=dk.map((d,i)=>({d,l:`);
    for (const [period, className, metric, title] of [
      ["daily", "daily-chart", "q", "%QUALIFICADA"],
      ["daily", "daily-chart", "b", "%QUEBRA"],
      ["weekly", "week-chart", "q", "%QUALIFICADA"],
      ["weekly", "week-chart", "b", "%QUEBRA"],
    ])
      adapt(
        `class="pres-panel chart-card ${className}"><div class="mini-title">${title}`,
        `class="pres-panel chart-card ${className}" data-qq-chart="${period}:${metric}"><div class="mini-title">${title}`,
      );
    adapt("bars(daysQ,color,meta[f])", "bars(daysQ,color,meta[f],false,NM[f]+' · %Qualificada')");
    adapt(
      "bars(daysB,color,metaQuebra[f])",
      "bars(daysB,color,metaQuebra[f],false,NM[f]+' · %Quebra')",
    );
    adapt(
      "barsWeekly(weekItems('q'),color,meta[f])",
      "barsWeekly(weekItems('q'),color,meta[f],NM[f]+' · %Qualificada')",
    );
    adapt(
      "barsWeekly(weekItems('b'),color,metaQuebra[f])",
      "barsWeekly(weekItems('b'),color,metaQuebra[f],NM[f]+' · %Quebra')",
    );
    const categoryBinding =
      " document.querySelectorAll('[data-cat][data-day]').forEach(el=>el.onclick=()=>{const cat=";
    adapt(
      categoryBinding,
      " wireQQChartDrilldown($('view'),{records:am,days:dk,weeks:wk.map(item=>item.w),months:meses,front:NM[f]},(records,label,metric)=>qqOpenGeneralRecords(records,label,'offenders',metric));\n" +
        categoryBinding,
    );
    adapt(
      "function bars(items,color,meta,loginDaily=false){",
      "function bars(items,color,meta,loginDaily=false,frontChart=''){",
    );
    adapt(
      "  const txt=ok?'var(--ok)':'#555';",
      "  const txt=ok?'var(--ok)':'#555';\n  if(frontChart)s+=qqChartPointMarkup(k,frontChart+' · '+(i.d?i.d.split('-').reverse().join('/'):i.l)+': '+pct(i.v,2),{x:10+k*bw+bw*.08,width:bw*.84,height:H});",
    );
    adapt("if(loginDaily)s+='</g>';", "if(loginDaily||frontChart)s+='</g>';");
    adapt(
      "function barsWeekly(items,color,meta){",
      "function barsWeekly(items,color,meta,frontChart=''){",
    );
    adapt(
      "fill=ok?'var(--ok)':color,txt=ok?'var(--ok)':'#555';s+=",
      "fill=ok?'var(--ok)':color,txt=ok?'var(--ok)':'#555';if(frontChart)s+=qqChartPointMarkup(k,frontChart+' · '+i.l+': '+pct(i.v,2),{x:9+k*bw+bw*.08,width:bw*.84,height:H});s+=",
    );
    adapt(
      '${H-7}" text-anchor="middle" fill="#555" font-size="12">${i.l}</text>`});',
      '${H-7}" text-anchor="middle" fill="#555" font-size="12">${i.l}</text>`;if(frontChart)s+=\'</g>\';});',
    );
    // Bind the ranking to the same scoped period rows as the original login matrix.
    adapt("   <h3>LOGINS | EVOLUÇÃO DIÁRIA NO PERÍODO</h3>", "   ${qqLoginMatrixHeading}");
    const loginDayBinding = " document.querySelectorAll('[data-login-day]').forEach(bar=>{";
    adapt(
      loginDayBinding,
      " const rankingDates=[qqDates.start,qqDates.end].map(d=>d?d.split('-').reverse().join('/'):'');\n" +
        " const rankingContext=[S.city||'Todas as cidades',periodLabel,rankingDates[0]?'De '+rankingDates[0]:'',rankingDates[1]?'Até '+rankingDates[1]:''].filter(Boolean).join(' · ');\n" +
        " qqLoginRanking.bind(visibleRows,{front:NM[f],indicator:key==='q'?'%Qualificada':'%Quebra',context:rankingContext,rate:v=>pct(v,2),affected:r=>affectedLabel(r.month)},\n" +
        "  (r,back)=>qqOpenOrders(r.login,r.recs,null,`${NM[f]} · Período ${periodLabel} · ${lab}: ${pct(r.monthVal,2)} · ${affectedLabel(r.month)} afetada(s) / ${r.month.n} OS`,back,'← Voltar ao ranking'));\n" +
        loginDayBinding,
    );
    adapt(
      " modal.setAttribute('aria-hidden','true');\n document.body.style.overflow='';\n}",
      " modal.setAttribute('aria-hidden','true');\n document.body.style.overflow='';\n qqLoginRanking.restoreFocus();\n}",
    );
    adapt(
      "function closeDetails(){const modal=$('catModal');modal?.classList.remove('on');modal?.setAttribute('aria-hidden','true');document.body.style.overflow='';qqEvolutionPickerOpen=false;}",
      "function closeDetails(){closeCategoryModal();qqEvolutionPickerOpen=false;}",
    );
  }
  if (kind === "tc") {
    const adapt = (from, to) => {
      if (!code.includes(from)) throw Error("Review the TC filter adapter before porting.");
      code = code.replace(from, to);
    };
    adapt(
      "uniq([...state.multi.city].map(presentationCityLabel))",
      "qualityCityOptions(state.multi.city)",
    );
    adapt(
      "uniq(state.rows.map(x=>presentationCityLabel(x.city)).filter(Boolean)).sort((a,b)=>a.localeCompare(b,'pt-BR'))",
      "qualityCityOptions(state.rows.map(x=>x.city))",
    );
    adapt(
      "let selected=presentationSelectedCityLabel();",
      "const selected=qualityCityKey(presentationSelectedCityLabel());",
    );
    adapt(
      "class=\"presentation-city-btn ${selected===c?'on':''}\"",
      "class=\"presentation-city-btn ${selected===qualityCityKey(c)?'on':''}\"",
    );
    adapt(
      "const reqGroup=presentationCityLabel(__presentationRequestedCity);",
      "const reqGroup=qualityCityKey(__presentationRequestedCity);",
    );
    adapt(
      "presentationCityLabel(c).toLocaleUpperCase('pt-BR')===reqGroup.toLocaleUpperCase('pt-BR')",
      "qualityCityKey(c)===reqGroup",
    );
    adapt(
      "  const cities=new Map();\n  for(const r of periodRows()){\n   const city=presentationCityLabel(r.city);if(!city||!r.login)continue;\n   if(!cities.has(city))cities.set(city,new Set());cities.get(city).add(svFor(r.login));",
      "  const cities=new Map(),names=new Set();\n  for(const r of periodRows()){\n   const key=qualityCityKey(r.city);if(!key||!r.login)continue;\n   names.add(r.city);\n   if(!cities.has(key))cities.set(key,new Set());cities.get(key).add(svFor(r.login));",
    );
    adapt(
      "[...cities.keys()].sort((a,b)=>a.localeCompare(b,'pt-BR')).flatMap(city=>[...cities.get(city)]",
      "qualityCityOptions(names).flatMap(city=>[...cities.get(qualityCityKey(city))]",
    );
    adapt(
      "   if(!active||slide.panel!=='tc'||!slide.city||!slide.supervisor||!list().some(s=>s.city===slide.city&&s.supervisor===slide.supervisor))return false;\n   state.multi.city.clear();for(const r of state.rows)if(presentationCityLabel(r.city)===slide.city)state.multi.city.add(r.city);",
      "   const key=qualityCityKey(slide.city);\n   if(!active||slide.panel!=='tc'||!key||!slide.supervisor||!list().some(s=>qualityCityKey(s.city)===key&&s.supervisor===slide.supervisor))return false;\n   state.multi.city.clear();presentationCityMembers(slide.city).forEach(city=>state.multi.city.add(city));",
    );
    adapt(
      "if(state.ready)svReconcileSelection(tcSupervisors",
      "if(state.ready&&!document.body.classList.contains('presentation-mode'))svReconcileSelection(tcSupervisors",
    );
    // Keep source data untouched. Confirmed QQ periods are view-time cohorts;
    // other competencies and VT preserve their DATA_NOTA closing logic.
    adapt(
      "function monthKey(r){return r.year&&r.month?String(r.year)+'-'+String(r.month).padStart(2,'0'):''}",
      "const tcPeriodMonths=new WeakMap();\n    function monthKey(r){if(tcPeriodMonths.has(r))return tcPeriodMonths.get(r);const month=referenceTCRecordMonth(r,environment.technicalVisit);tcPeriodMonths.set(r,month);return month;}",
    );
    adapt(
      "/* Monthly certification uses DATA_NOTA; work-day productivity stays unchanged. */",
      "/* Confirmed QQ closings use FIM_TRABALHO; VT and other months retain DATA_NOTA. */",
    );
    adapt(
      "const suggestedEnd=month?new Date(Date.UTC(year,mo,0)-lag*TC_DAY_MS).toISOString().slice(0,10):'';",
      "const closing=referenceTCClosing(month,environment.technicalVisit);\n const suggestedEnd=closing?.end||(month?new Date(Date.UTC(year,mo,0)-lag*TC_DAY_MS).toISOString().slice(0,10):'');",
    );
    adapt(
      "const end=Number.isFinite(tcProjectionEpoch(saved.end))?saved.end:suggestedEnd;",
      "const end=closing?.end||(Number.isFinite(tcProjectionEpoch(saved.end))?saved.end:suggestedEnd);",
    );
    adapt(
      "state.projectionContext={month,loaded,reference,end,suggestedEnd,lag,calendarDays,workDays,pointedOrders};",
      "state.projectionContext={month,loaded,reference,end,suggestedEnd,lag,calendarDays,workDays,pointedOrders,closing};",
    );
    adapt(
      "const endLabel=Number.isFinite(tcProjectionEpoch(tcProjectionPlans[c.month]?.end))?'fechamento':'fechamento sugerido';",
      "const endLabel=c.closing?'fechamento confirmado':Number.isFinite(tcProjectionEpoch(tcProjectionPlans[c.month]?.end))?'fechamento':'fechamento sugerido';",
    );
    adapt(
      "${esc(monthLabel(c.month))} · base até",
      "${esc(monthLabel(c.month))}${c.closing?' · período <b>'+date(c.closing.start)+' a '+date(c.closing.end)+'</b>':''} · base até",
    );
    adapt(
      'id="tcProjectionEnd" type="date" value="${c.end}"',
      'id="tcProjectionEnd" type="date" value="${c.end}" ${c.closing?\'readonly\':\'\'}',
    );
    adapt(
      "Fechamento sugerido: fim da competência por DATA_NOTA menos ${c.lag} dias de defasagem observada. Ajuste a data ao fechamento oficial.",
      "${c.closing?'Fechamento confirmado: '+date(c.closing.start)+' a '+date(c.closing.end)+', inclusive, por FIM_TRABALHO.':'Fechamento sugerido: fim da competência por DATA_NOTA menos '+c.lag+' dias de defasagem observada. Ajuste a data ao fechamento oficial.'}",
    );
    adapt(
      "$('#tcProjectionEnd').onchange=e=>{const v=e.target.value;",
      "$('#tcProjectionEnd').onchange=e=>{const v=e.target.value;if(c.closing&&v!==c.closing.end){e.target.value=c.closing.end;$('#tcProjectionError').textContent='O fechamento confirmado desta competência é '+date(c.closing.end)+'.';return;}",
    );
    adapt(
      "Competência por DATA_NOTA; filtro de datas e dias de produtividade por FIM_TRABALHO.",
      "${esc(referenceTCPeriodDescription(environment.technicalVisit))}",
    );
    adapt(
      "A comparação mensal respeita DATA_NOTA",
      "A comparação mensal respeita ${environment.technicalVisit?'DATA_NOTA':'o fechamento confirmado'}",
    );
    adapt(
      "A competência vem da data da nota; o dia de trabalho vem de FIM_TRABALHO.",
      "${environment.technicalVisit?'A competência vem da data da nota; o dia de trabalho vem de FIM_TRABALHO.':esc(referenceTCPeriodDescription())}",
    );
    adapt(
      "Competência por DATA_NOTA.</div></section>",
      "${environment.technicalVisit?'Competência por DATA_NOTA.':esc(referenceTCPeriodDescription())}</div></section>",
    );
    adapt(
      "showTech=function(a){tcBaseShowTech(a);",
      "showTech=function(a){tcBaseShowTech(a);const closing=referenceTCClosing(a.tcMonth||(tcSelectedMonths().length===1?tcSelectedMonths()[0]:''),environment.technicalVisit);if(closing)$('#modalBody').insertAdjacentHTML('afterbegin','<p class=\"tc-detail-note\">Fechamento: '+tcDateLabel(closing.start)+' a '+tcDateLabel(closing.end)+', inclusive.</p>');",
    );
    adapt(
      "/* The two fixed columns always use the newest DATA_NOTA month in the full base. */",
      "/* Reference columns follow the latest selected DATA_NOTA competence. */",
    );
    adapt(
      "state.currentMonth=uniq(state.rows.filter(tcDatePass).map(monthKey)).sort().at(-1)||'';",
      "state.currentMonth=referenceTCMonth(uniq(state.rows.filter(tcDatePass).map(monthKey)),tcSelectedMonths());",
    );
    adapt(
      'title="Último mês disponível na base"',
      'title="Competência de referência do filtro de meses"',
    );
    adapt(
      "  const rank=tcCurrentRank(a)-tcCurrentRank(b);if(rank)return rank;",
      "  // In VT, an explicit name sort spans all certification groups.\n  if(!environment.technicalVisit||key!=='name'){const rank=tcCurrentRank(a)-tcCurrentRank(b);if(rank)return rank;}",
    );
    adapt(
      " const currentLabel=state.currentMonth?monthLabel(state.currentMonth):'Sem mês na base';",
      " const alphabetical=environment.technicalVisit&&state.sort.key==='name';\n const statusTitle=environment.technicalVisit?'Clique para colocar os ofensores primeiro':'Ordenação fixa: ofensores da competência de referência primeiro';\n const currentLabel=state.currentMonth?monthLabel(state.currentMonth):'Sem mês na base';",
    );
    adapt(
      " · ofensores primeiro · clique na certificação para ver os contratos.",
      " · '+(alphabetical?'ordem alfabética':'ofensores primeiro')+' · clique na certificação para ver os contratos.",
    );
    adapt(
      "data-sort=\"name\">TÉCNICO${marks('name')}",
      "data-sort=\"name\"${alphabetical?' aria-sort=\"'+(state.sort.dir>0?'ascending':'descending')+'\"':''}>TÉCNICO${marks('name')}",
    );
    adapt(
      'title="Ordenação fixa: ofensores do último mês primeiro">CERTIFICAÇÃO ▲<small>${esc(currentLabel)}</small><small class="tc-current-priority">Ofensores primeiro</small>',
      "title=\"${statusTitle}\">CERTIFICAÇÃO${alphabetical?'':' ▲'}<small>${esc(currentLabel)}</small>${alphabetical?'':'<small class=\"tc-current-priority\">Ofensores primeiro</small>'}",
    );
    adapt(
      "\n    const $ = s => document.querySelector(s)",
      "\nconst tcSelectedUnits = new Set();\n    const $ = s => document.querySelector(s)",
    );
    adapt(
      "if($('#fBaseUnit').value&&r.baseUnit!==$('#fBaseUnit').value)return false;",
      "if(tcSelectedUnits.size?!tcSelectedUnits.has(r.baseUnit):($('#fBaseUnit').value&&r.baseUnit!==$('#fBaseUnit').value))return false;",
    );
    adapt("function resetFilters(){", "function resetFilters(){\n      tcSelectedUnits.clear();");
    adapt(
      "['#fRule', '#fBaseUnit', '#fCompany', '#fSub', '#fMap'].forEach(id => $(id).addEventListener('change', render));",
      "['#fRule', '#fCompany', '#fSub', '#fMap'].forEach(id => $(id).addEventListener('change', render)); $('#fBaseUnit').addEventListener('change',()=>window.setUnifiedUnits($('#fBaseUnit').value?[$('#fBaseUnit').value]:[]));",
    );
    adapt(
      "function presentationCityMembers(label){\n      const grp=presentationCityLabel(label);\n      if(grp==='Natal / Parnamirim'){\n        const avail=uniq(state.rows.map(x=>x.city));\n        return ['Natal','Parnamirim'].filter(v=>avail.includes(v));\n      }\n      return grp?[grp]:[];\n    }",
      "function presentationCityMembers(label){\n      return referenceCityMembers(label,state.rows.map(row=>row.city));\n    }",
    );
    adapt(
      "return {units,selected:value?[value]:[],multiple:false,ready:state.ready};",
      "return {units,selected:tcSelectedUnits.size?[...tcSelectedUnits]:value?[value]:[],multiple:true,ready:state.ready};",
    );
    adapt(
      "if(selected.length>1||selected.some(unit=>!units.includes(unit)))return false;\n $('#fBaseUnit').value=selected[0]||'';render();return true;",
      "if(selected.some(unit=>!units.includes(unit)))return false;\n tcSelectedUnits.clear();selected.forEach(unit=>tcSelectedUnits.add(unit));\n $('#fBaseUnit').value=selected.length===1?selected[0]:'';render();return true;",
    );
    adapt(
      "const snapshot={filters:Object.fromEntries(filterIds.map(id=>[id,$('#'+id).value]))",
      "const snapshot={units:[...tcSelectedUnits],filters:Object.fromEntries(filterIds.map(id=>[id,$('#'+id).value]))",
    );
    adapt(
      "filterIds.forEach(id=>$('#'+id).value='');Object.values(state.multi).forEach(set=>set.clear());tcSupervisors.clear();",
      "tcSelectedUnits.clear();filterIds.forEach(id=>$('#'+id).value='');Object.values(state.multi).forEach(set=>set.clear());tcSupervisors.clear();",
    );
    adapt(
      "active=false;document.body.classList.remove('slides-frame-active');unlock();closeDetails();if(!snapshot)return;",
      "active=false;document.body.classList.remove('slides-frame-active');unlock();closeDetails();if(!snapshot)return;\n   tcSelectedUnits.clear();(snapshot.units||[]).forEach(unit=>tcSelectedUnits.add(unit));",
    );
    // Per-panel targets: QQ e Certificação uses 150; VT keeps 175.
    // Match the unchanged original HTML's 127-point rule, then use the config.
    const originalRule =
      "function tcRule(){return {rev:.0701,tec:.95,prod:127,strict:false,label:'Regra vigente em todas as operações: revisita < 7,01%; TEC1 ≥ 95%; produtividade ≥ 127 pontos/dia'};}";
    if (!code.includes(originalRule))
      throw Error("Review the TC rule before porting this reference.");
    code = code.replace(
      originalRule,
      "function tcRule(){return referenceCertificationRule(environment.technicalVisit);}",
    );
    code = code.replace(
      "$('#prodMeta').textContent='≥ 127 pontos/dia';",
      "$('#prodMeta').textContent='≥ '+tcRule().prod+' pontos/dia';$('#fRule option[value=\"fixed\"]').textContent='Todas as operações · ≥ '+tcRule().prod+' pontos/dia';",
    );
    code = code.replace(
      "limite inclusivo de 127 pontos/dia",
      "limite inclusivo de ${tcRule().prod} pontos/dia",
    );
    code = code.replace(
      '<small class="sv-sub">Meta ≥ 127</small>',
      "<small class=\"sv-sub\">Meta ≥ '+tcRule().prod+'</small>",
    );
  }
  if (kind === "qq") {
    const declaration = /QQ_BREAK_GOAL=(Object\.freeze\(\{[^}]+\}\));/;
    if (!declaration.test(code)) throw Error("QQ default break goals declaration not found.");
    code = code.replace(
      declaration,
      "QQ_DEFAULT_BREAK_GOAL=$1;\nconst QQ_BREAK_GOAL={...QQ_DEFAULT_BREAK_GOAL};",
    );
    code = code
      .replaceAll("pct(goal,0)", "qqGoalPercent(goal)")
      .replaceAll("pct(QQ_BREAK_GOAL.MIG,0)", "qqGoalPercent(QQ_BREAK_GOAL.MIG)")
      .replaceAll("pct(QQ_BREAK_GOAL[front],0)", "qqGoalPercent(QQ_BREAK_GOAL[front])")
      .replace(
        "const max=Math.max(.4,...units.flatMap",
        "const max=Math.max(.4,...Object.values(QQ_BREAK_GOAL),...units.flatMap",
      );
  }
  if (kind === "tc") {
    // Apply the same city-specific productivity policy as the maintained renderer.
    const cityProductivity = [
      [
        "function tcRule(){return referenceCertificationRule(environment.technicalVisit);}",
        "let tcVisibleCities=[];\n    function tcRule(a){return referenceCertificationRule(environment.technicalVisit,a?.cities??tcVisibleCities);}",
      ],
      ["function tcProdOK(v){const t=tcRule();", "function tcProdOK(v,a){const t=tcRule(a);"],
      [
        "function tcRefreshRuleLabels(){",
        "function tcRefreshRuleLabels(){tcVisibleCities=uniq(state.rows.filter(rowPass).map(r=>r.city));",
      ],
      [
        "$('#prodMeta').textContent='≥ '+tcRule().prod+' pontos/dia';",
        "$('#prodMeta').textContent=tcMetricTarget('prod');",
      ],
      [
        "$('#fRule option[value=\"fixed\"]').textContent='Todas as operações · ≥ '+tcRule().prod+' pontos/dia';",
        "$('#fRule option[value=\"fixed\"]').textContent='Regra do recorte · '+tcMetricTarget('prod');",
      ],
      ["prodOK=tcProdOK(a.prod)", "prodOK=tcProdOK(a.prod,a)"],
      ["function goodMetric(v, k)", "function goodMetric(v, k, a)"],
      ["tcTecOK(v) : tcProdOK(v)", "tcTecOK(v) : tcProdOK(v,a)"],
      ["goodMetric(avg, k)", "goodMetric(avg, k, a)"],
      ["goodMetric(v, k) ?", "goodMetric(v, k, a) ?"],
      ["goodMetric(o.avg, state.metric)", "goodMetric(o.avg, state.metric, o.a)"],
      ["goodMetric(v, state.metric)", "goodMetric(v, state.metric, o.a)"],
      [
        "['prod', 'PONTOS/DIA', 'meta '+(tcRule().strict?'>':'≥')+' '+tcRule().prod]",
        "['prod', 'PONTOS/DIA', 'meta '+tcMetricTarget('prod')]",
      ],
      ["who, S, 'prod', tcRule().prod,", "who, S, 'prod', tcRule(a).prod,"],
      [
        "A produtividade usa o limite inclusivo de ${tcRule().prod} pontos/dia informado nesta revisão.",
        "Produtividade no recorte: ${esc(tcMetricTarget('prod'))}. A regra é aplicada por técnico conforme os municípios dos seus atendimentos.",
      ],
      [
        "function tcMetricTarget(k){const t=tcRule();return",
        "function tcMetricTarget(k,a){const t=tcRule(a);if(k==='prod'&&!a)return referenceProductivityTarget(environment.technicalVisit,tcVisibleCities);return",
      ],
      ["goodMetric(value,k)", "goodMetric(value,k,a)"],
      ["!tcProdOK(days.get(r.day))", "!tcProdOK(days.get(r.day),a)"],
      ["goodMetric(ctx.value,k)", "goodMetric(ctx.value,k,ctx.totals)"],
      [
        "<small>Meta ${tcMetricTarget(k)}</small>",
        "<small>Meta ${tcMetricTarget(k,ctx.totals)}</small>",
      ],
      ["!tcProdOK(total)", "!tcProdOK(total,ctx.a)"],
      ["const rule=tcRule(),D=ctx.workDays", "const rule=tcRule(a),D=ctx.workDays"],
      ["tcProdOK(current.prod)", "tcProdOK(current.prod,current)"],
      [
        "<small>Meta ${esc(tcMetricTarget(k))}</small>",
        "<small>Meta ${esc(tcMetricTarget(k,a))}</small>",
      ],
      ["function tcSupervisorValue(value,key){", "function tcSupervisorValue(value,key,a){"],
      ["tcProdOK(value),label=", "tcProdOK(value,a),label="],
      ["Meta ≥ '+tcRule().prod+'", "'+esc(tcMetricTarget('prod'))+'"],
      ["tcSupervisorValue(s.prod,'prod')", "tcSupervisorValue(s.prod,'prod',s)"],
      [
        "return {n:items.length,evaluated,certified,score:",
        "return {cities:new Set(items.flatMap(a=>[...a.cities])),n:items.length,evaluated,certified,score:",
      ],
    ];
    for (const [from, to] of cityProductivity) {
      if (!code.includes(from)) throw Error("Review TC city-productivity adapter: " + from);
      code = code.replaceAll(from, to);
    }
    code = code
      .replace(
        "root.querySelector('[data-tc-all]').onchange=()=>window.setUnifiedMonths([]);",
        "root.querySelector('[data-tc-all]').onchange=e=>window.setUnifiedMonths(referenceMonthSelection(months,selected,'*',e.target.checked));",
      )
      .replace(
        "root.querySelectorAll('[data-tc-month]').forEach(box=>box.onchange=()=>{const values=[...root.querySelectorAll('[data-tc-month]:checked')].map(x=>x.dataset.tcMonth);if(!values.length){box.checked=true;return;}window.setUnifiedMonths(values);});",
        "root.querySelectorAll('[data-tc-month]').forEach(box=>box.onchange=()=>window.setUnifiedMonths(referenceMonthSelection(months,selected,box.dataset.tcMonth,box.checked)));",
      )
      .replace(
        "state.selectedMonths=defaults?[]:tcSelectedMonths().filter(m=>available.includes(m));",
        "state.selectedMonths=defaults?(environment.technicalVisit?[]:referenceMonthSelection(available,[],'*',false)):tcSelectedMonths().filter(m=>available.includes(m));",
      );
  }
  const load =
    kind === "qq"
      ? `
  window.loadProjectData = payload => {
    const previous = RECS.length > 0;
    RECS = payload.rows.map(row => ({...row}));
    for (const key of Object.keys(NAME_MAP)) delete NAME_MAP[key];
    Object.assign(NAME_MAP, payload.names || {});
    for (const key of Object.keys(SUPERVISOR_MAP)) delete SUPERVISOR_MAP[key];
    Object.assign(SUPERVISOR_MAP, window.parent.getSupervisorMap?.() || {});
    window.qqDataReady = true; init(!previous);
    msg(RECS.length.toLocaleString('pt-BR')+' registros de QQ carregados do sistema.');
  };
  window.getUnifiedSupervisors = () => {
    const units=getMulti('fUn'),clusters=getMulti('fCl'),months=getMulti('fMes');
    const cityKey=qualityCityKey(S.city);
    const rows=RECS.filter(row=>qqDatePass(row)&&units.includes(row.un)&&clusters.includes(row.cl)&&months.includes(row.d.slice(0,7))&&qqCityPass(row,cityKey));
    return {supervisors:[...svCounts(rows,'lt')].map(([name,logins])=>({name,count:logins.size})),selected:[...S.supervisors]};
  };
  window.setUnifiedSupervisors = values => {
    S.supervisors.clear();values.forEach(value=>S.supervisors.add(value));S.login=null;S.loginSearch='';draw();
  };
  const qqDrawBeforeUnifiedSupervisor=draw;
  draw=function(){if(qqLoginRanking.isOpen())closeCategoryModal();qqDrawBeforeUnifiedSupervisor();window.parent.refreshUnifiedMonth?.();};
  window.redraw = () => draw();
  window.isModalOpen = () => $('catModal').classList.contains('on');
  window.closeModal = closeCategoryModal;
  window.getProjectState = () => ({rows:RECS,context:qqGeneralContext()});
  window.openDataAudit = tcCount => {
    $('catModalTitle').textContent='Conferência dos dados';
    $('catModalSub').textContent='Bases publicadas neste sistema • registros de origem preservados';
    const units=group(RECS,row=>row.un);
    $('catModalBody').innerHTML='<p>QQ: <b>'+RECS.length.toLocaleString('pt-BR')+'</b> registros. Técnico Certificado: <b>'+Number(tcCount).toLocaleString('pt-BR')+'</b> registros na base deste módulo.</p><table class="qq-orders"><thead><tr><th>Unidade de origem</th><th>O.S.</th><th>Primeira agenda</th><th>Última agenda</th></tr></thead><tbody>'+Object.entries(units).sort(([a],[b])=>a.localeCompare(b)).map(([unit,rows])=>{const dates=rows.map(row=>row.d).filter(Boolean).sort();return '<tr><td>'+qqEscape(unit)+'</td><td>'+rows.length+'</td><td>'+qqEscape(dates[0]||'—')+'</td><td>'+qqEscape(dates.at(-1)||'—')+'</td></tr>';}).join('')+'</tbody></table><p>Arquivos sobrepostos atualizam os mesmos atendimentos e incluem apenas os novos. Unidades e períodos ausentes no novo arquivo permanecem na base. Esta conferência mostra a base completa; os gráficos respeitam os filtros selecionados.</p>';
    $('catModal').classList.add('on');$('catModal').setAttribute('aria-hidden','false');document.body.style.overflow='hidden';
  };
  $('file').accept='.xlsx'; $('file').onchange=async e=>{const input=e.currentTarget,files=[...input.files||[]];input.value='';for(const file of files)await environment.importFile('qq',file);};
  $('drop').ondrop=async e=>{e.preventDefault();const files=[...e.dataTransfer.files];for(const file of files)await environment.importFile('qq',file);};
  $('qqImportMode').querySelector('option[value="replace"]')?.remove();
  $('clr').hidden=true;
  if(!environment.editable){$('drop').hidden=true;$('file').disabled=true;$('qqImportMode').hidden=true;document.querySelector('.qq-import-help').hidden=true;}
  function qqGoalPercent(goal){return pct(goal,Number.isInteger(goal*100)?0:2);}
  bindQQMigrationGoal(document,QQ_BREAK_GOAL,()=>draw());
  init(true); window.qqDataReady=true;
  `
      : `
  window.loadProjectData = payload => {
    const previous = state.rows.length > 0;
    state.rows=payload.rows.map(row=>({...row}));state.keys=new Set(state.rows.map(tcRowKey));
    for(const key of Object.keys(TECH_MAP))delete TECH_MAP[key];Object.assign(TECH_MAP,payload.techMap||{});
    for(const row of state.rows){const key=svLogin(row.login),name=svValidTechnicianName(row.name,key);TECH_MAP[key]={...TECH_MAP[key],...(name?{name}:{}),company:row.company||TECH_MAP[key]?.company||row.baseUnit};}
    for(const key of Object.keys(TC_NAME_UPDATES))delete TC_NAME_UPDATES[key];Object.assign(TC_NAME_UPDATES,payload.nameUpdates||{});
    for(const key of Object.keys(SUPERVISOR_MAP))delete SUPERVISOR_MAP[key];Object.assign(SUPERVISOR_MAP,window.parent.getSupervisorMap?.()||{});
    state.ready=true;applyMaps();initFilters(!previous);setLoading(false);render();
    $('#fileMeta').textContent=state.rows.length.toLocaleString('pt-BR')+' registros de TC carregados do sistema.';
  };
  window.getUnifiedSupervisors = () => ({supervisors:[...svCounts(state.rows.filter(row=>rowPass(row,false,true)),'login')].map(([name,logins])=>({name,count:logins.size})),selected:[...tcSupervisors]});
  window.setUnifiedSupervisors = values => {
    tcSupervisors.clear();values.forEach(value=>tcSupervisors.add(value));state.focus=null;render();
  };
  const tcRenderBeforeUnifiedSupervisor=render;
  render=function(){tcRenderBeforeUnifiedSupervisor();window.parent.refreshUnifiedMonth?.();};
  window.redraw = () => render();
  window.isModalOpen = () => $('#modal').classList.contains('show');
  window.closeModal = () => tcCloseModal();
  window.getProjectState = () => ({rows:state.rows,result:state.result});
  $('#fileInput').onchange=async e=>{const input=e.currentTarget,files=[...input.files||[]];input.value='';for(const file of files)await environment.importFile('tc',file);};
  $('#dropzone').ondrop=async e=>{e.preventDefault();const files=[...e.dataTransfer.files];for(const file of files)await environment.importFile('tc',file);};
  $('#btnCad').onclick=()=>window.parent.show('supervisors');$('#btnClear').hidden=true;
  if(!environment.editable){$('#dropzone').hidden=true;$('#fileInput').disabled=true;$('#btnCad').hidden=true;}
  state.ready=true;initFilters(true);setLoading(false);render();
  `;
  const imports =
    kind === "tc"
      ? 'import { referenceCertificationRule, referenceProductivityTarget } from "../reference-certification-rule";\nimport { referenceCityMembers } from "../reference-city-members";\nimport { referenceTCMonth } from "../reference-tc-month";\nimport { referenceMonthSelection } from "../reference-month-selection";\nimport { referenceTCClosing, referenceTCRecordMonth, referenceTCPeriodDescription } from "../reference-tc-period";\n'
      : 'import { qqChartPointMarkup, wireQQChartDrilldown } from "../reference-qq-charts";\nimport { bindQQMigrationGoal } from "../reference-qq-goals";\nimport { createQQLoginRanking, qqLoginMatrixHeading } from "../reference-qq-login-ranking";\n';
  const setup = kind === "qq" ? "const qqLoginRanking=createQQLoginRanking(document);\n" : "";
  const cityImport =
    'import { qualityCityKey, qualityCityLabel as presentationCityLabel, qualityCityOptions } from "../../../lib/quality-city";\n';
  const output = `// Reviewed reference ${hash}; generated visual engine. No personal seed data.\n${imports}${cityImport}export function ${name}(environment) {\nconst {document,window,localStorage,location,ResizeObserver,setTimeout,clearTimeout,requestAnimationFrame}=environment;\n${setup}${code}\n${load}\nreturn window;\n}\n`;
  fs.writeFileSync(`${folder}/${kind}-engine.js`, output);
  fs.writeFileSync(
    `${folder}/${kind}-engine.d.ts`,
    `import type { ReferenceEnvironment, ReferenceEngine } from "../reference-types";\nexport function ${name}(environment: ReferenceEnvironment): ReferenceEngine;\n`,
  );
  const scoped = postcss.parse(style(frame));
  scoped.walkRules((rule) => {
    rule.selectors = rule.selectors.map((selector) =>
      selector
        .replace(
          /(^|[\s>+~,(])(?:body|html)(?=[:.#\s>+~),\[]|$)/g,
          (_, prefix) => prefix + ".reference-body",
        )
        .replace(/:root/g, ":host"),
    );
  });
  // The HTML has no web-font download. Avoid accidentally picking up the
  // application's globally downloaded Inter instead of its original fallback.
  if (kind === "tc")
    scoped.walkDecls("font-family", (decl) => {
      decl.value = decl.value.replace(/\bInter\b/g, '"Quality Reference Inter"');
    });
  scoped.walkAtRules("media", (rule) => {
    if (/^(\s*\((min|max)-(width|height):[^)]+\)\s*(and\s*)?)+$/.test(rule.params)) {
      rule.name = "container";
      rule.params = "quality-frame " + rule.params;
    }
  });
  const css =
    (kind === "tc"
      ? '@font-face{font-family:"Quality Reference Inter";src:local("Inter");font-weight:100 900;}\n'
      : "") +
    scoped
      .toString()
      .replace(/([\d.]+)vh/g, (_, n) => `calc(var(--reference-viewport) * ${Number(n) / 100})`)
      .replace(/([\d.]+)vw/g, (_, n) => `calc(var(--reference-width) * ${Number(n) / 100})`);
  templates.push(
    `export const ${kind}Style=${JSON.stringify(css)};\nexport const ${kind}Markup=${JSON.stringify(body(frame))};`,
  );
}
// Extract only the original outer toolbar. No frame/audit/data/script is shipped.
const outer = html.replace(/<iframe\b[^>]*srcdoc="[\s\S]*?"[^>]*>[\s\S]*?<\/iframe>/g, "");
const toolbar = plain(outer).match(/<header class="top">([\s\S]*?)<\/header>/)[0];
const tree = postcss.parse(style(outer));
tree.walkRules((rule) => {
  if (rule.parent.type === "atrule" && /keyframes/.test(rule.parent.name)) return;
  rule.selectors = rule.selectors.map((selector) =>
    /(^|[\s>+~,(])body(?=[:.#\s>+~),\[]|$)|:root/.test(selector)
      ? selector
          .replace(
            /(^|[\s>+~,(])body(?=[:.#\s>+~),\[]|$)/g,
            (_, prefix) => prefix + ".quality-reference",
          )
          .replace(/:root/g, ".quality-reference")
      : `.quality-reference ${selector}`,
  );
});
templates.push(`export const referenceToolbar=${JSON.stringify(toolbar)};`);
fs.writeFileSync(
  `${folder}/templates.ts`,
  `// Extracted visual markup/styles only, no datasets or executable scripts.\n${templates.join("\n")}\n`,
);
fs.writeFileSync(`${folder}/toolbar.css`, tree.toString());
console.log(
  JSON.stringify({
    sourceHash: hash,
    seedDataExcluded: true,
    iframesExcluded: true,
    originalStylesAndSVG: true,
  }),
);
