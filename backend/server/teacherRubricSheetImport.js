function levelNumber(label) {
  const text = String(label || '').trim();
  const match = text.match(/^\s*(?:Level\s*)?([1-6])(?:\s|[—–:.)-]|$)/i) || text.match(/\(([1-6])\)\s*$/);
  return match ? Number(match[1]) : null;
}
function rowsToRubric(rows, fallbackTitle = 'Imported Excel Rubric') {
  const usable = rows.map(row => row.map(cell => String(cell ?? '').trim())).filter(row => row.some(Boolean));
  const headerIndex = usable.findIndex(row => /criteri(on|a)/i.test(row[0]) && [4,5,6].includes(row.slice(1).filter(Boolean).length));
  if (headerIndex < 0) throw new Error('The spreadsheet needs a Criterion column followed by four, five or six labelled performance levels.');
  const header = usable[headerIndex];
  const columns = header.slice(1).map((label,index)=>({label,index:index+1,number:levelNumber(label)})).filter(col=>col.label);
  const numbered = columns.some(col=>col.number !== null);
  if (numbered && (columns.some(col=>col.number === null || col.number > columns.length) || new Set(columns.map(col=>col.number)).size !== columns.length)) {
    throw new Error('Performance headings must contain each numbered level exactly once.');
  }
  if (numbered) columns.sort((a,b)=>a.number-b.number);
  const labels=columns.map(col=>col.label);
  const criteria=usable.slice(headerIndex+1).filter(row=>row[0] && !/^criteri(on|a)/i.test(row[0])).map((row,index)=>({
    id:`imported-criterion-${index+1}`,name:row[0],weight:row[0].match(/\b(\d+(?:\.\d+)?)\s*%/)?.[1] || '',level_labels:labels,
    descriptors:Object.fromEntries(columns.map((col,i)=>[`level_${i+1}`,row[col.index] || '']))
  }));
  if (!criteria.length) throw new Error('No criteria were found below the performance headings.');
  return {title:usable.slice(0,headerIndex).flat().find(Boolean)||fallbackTitle, level_count:columns.length,level_labels:labels,criteria,raw_text:usable.map(row=>row.join(' | ')).join('\n')};
}
module.exports={rowsToRubric};
