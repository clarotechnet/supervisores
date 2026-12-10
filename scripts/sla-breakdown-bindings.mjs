// Retain the repository's added charts when porting a reviewed SLA HTML again.
export const slaBreakdownSetup =
  "const breakdownCharts=mountSlaBreakdowns(document,(rows,title,note)=>openDrill(rows,title,'all',{note}));";

function replaceOne(source, before, after) {
  if (source.split(before).length !== 2)
    throw Error("Unexpected SLA breakdown hook in reference: " + before.slice(0, 110));
  return source.replace(before, () => after);
}

export function applySlaBreakdownBindings(source) {
  const oldLog =
    " const logs=summarize(groupedCurrent.filter(g=>g.logs>0),g=>String(g.logs)).map(d=>({...d,value:d.rows.length})).sort((a,b)=>Number(b.name)-Number(a.name));\n" +
    " renderCountBars('logDistChart',logs,{label:'atendimentos',onClick:d=>drillFor(d,`Atendimentos com ${d.name} logs`,'all')});\n";
  const footer =
    "renderLogParticipation(monthly);renderUnitScope();renderOctoberComparison();renderBaseDeltas();";
  return replaceOne(
    replaceOne(
      replaceOne(source.replace(/\r\n/g, "\n"), oldLog, ""),
      footer,
      footer + "\n breakdownCharts.render(groupedCurrent,rawCurrent,serviceData,metricMode);",
    ),
    "function clearFilters(){selectedLocations.clear();",
    "function clearFilters(){breakdownCharts.clearCode();selectedLocations.clear();",
  );
}

export function applySlaBreakdownImportFields(source) {
  // Enrich only accepted rows; the optional columns do not alter duplicate validation.
  const detailed = "seen.set(row.recordKey,serial);prepared.push(row)";
  const consolidated = "attendanceSeen.set(attendanceKey,true);rows.push(row)";
  return replaceOne(
    replaceOne(
      source,
      detailed,
      "seen.set(row.recordKey,serial);addSlaBreakdownFields(row,r);prepared.push(row)",
    ),
    consolidated,
    "attendanceSeen.set(attendanceKey,true);addSlaBreakdownFields(row,source);rows.push(row)",
  );
}
