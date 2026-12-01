// Parse extracted rubric tables before attempting keyword-based prose detection.
function parseRubricTableText(text, title = 'Imported Teacher Rubric') {
  const lines = String(text || '').replace(/\r/g, '').split('\n').map(line => line.trim()).filter(Boolean);
  const headerIndex = lines.findIndex(line => {
    const cells = line.split('|').map(cell => cell.trim());
    return /criteri(on|a)/i.test(cells[0]) && [4,5,6].includes(cells.length - 1);
  });
  if (headerIndex < 0) return null;
  const labels = lines[headerIndex].split('|').slice(1).map(cell => cell.trim());
  const levelCount = labels.length;
  const blocks = [];
  let current = '';
  for (const line of lines.slice(headerIndex + 1)) {
    if (/^criteri(on|a)\s*\|/i.test(line)) continue; // Repeated page header.
    if (/^\d+[.)]\s+/.test(line) && current) { blocks.push(current); current = ''; }
    // Complete unnumbered pipe rows are also standalone criteria.
    if (line.split('|').length === levelCount + 1 && current && current.split('|').length === levelCount + 1) {
      blocks.push(current); current = '';
    }
    current += (current ? ' ' : '') + line;
  }
  if (current) blocks.push(current);
  const criteria = [];
  const warnings = [];
  for (const block of blocks) {
    const cells = block.split('|').map(cell => cell.trim());
    if (cells.length !== levelCount + 1 || !cells[0]) {
      warnings.push('Some extracted text could not be separated into complete criterion rows. Compare the preview with the original rubric.');
      continue;
    }
    const weight = cells[0].match(/\b(\d+(?:\.\d+)?)\s*%/);
    criteria.push({id:`imported-criterion-${criteria.length + 1}`, name:cells[0], weight:weight ? weight[1] : '',
      level_labels:labels,
      descriptors:Object.fromEntries(cells.slice(1).map((value,index)=>[`level_${index+1}`,value]))});
  }
  if (!criteria.length) return null;
  return {title, level_count:levelCount, level_labels:labels, criteria, raw_text:lines.join('\n'), warnings:[...new Set(warnings)]};
}
module.exports = { parseRubricTableText };
