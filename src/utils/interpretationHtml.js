const sanitize = require('sanitize-html');
const { parseDocument } = require('htmlparser2');
const ApiError = require('./ApiError');

const color = /^(?:#[0-9a-f]{3,8}|[a-z]{3,18}|rgba?\([\d., %]+\))$/i;
const width = /^(?:\d{1,3}(?:\.\d{1,5})?%|\d{1,4}px)$/;
const options = {
  allowedTags: 'p div span br hr h1 h2 h3 h4 h5 h6 strong b em i s strike u sub sup mark a ol ul li blockquote table thead tbody tfoot tr th td colgroup col caption'.split(' '),
  allowedAttributes: {
    '*': ['style'], a: ['href'], ol: ['start'], td: ['colspan','rowspan','colwidth'],
    th: ['colspan','rowspan','colwidth','scope'], col: ['span']
  },
  allowedSchemes: ['https','http','mailto'],
  allowProtocolRelative: false,
  allowedStyles: { '*': {
    color: [color], 'background-color': [color],
    'font-family': [/^["']?(Arial|Verdana|Georgia|Tahoma|Times New Roman|Courier New|Calibri|Helvetica|sans-serif|serif|monospace)["']?$/i],
    'font-size': [/^(?:[89]|[1-3]\d|4[0-8])(?:px|pt)$/],
    'text-align': [/^(left|center|right|justify|start|end)$/],
    'line-height': [/^(1|1\.15|1\.25|1\.5|1\.75|2)$/],
    'margin-left': [/^[1-6]em$/], 'font-weight': [/^(bold|[5-9]00)$/],
    'font-style': [/^italic$/], 'text-decoration': [/^(underline|line-through)$/],
    border: [/^[0-4]px (solid|dashed|dotted) (?:#[a-f0-9]{3,8}|[a-z]+|rgb\([\d, ]+\))$/i]
  }, table: {width:[width]}, td:{width:[width]}, th:{width:[width]}, col:{width:[width]} },
  transformTags: {a(tag, attrs) {
    return {tagName: tag, attribs: /^(https?:\/\/|mailto:)/i.test(attrs.href || '') ? attrs : {}};
  }},
  exclusiveFilter: frame => frame.tag === 'table' && !meaningful(frame.text),
};
const meaningful = value => Boolean(value.replace(/[\s\u200b-\u200d\ufeff]/g,''));
function clean(value, format = 'plain') {
  if (typeof value !== 'string' || !['plain','html'].includes(format) || Buffer.byteLength(value) > 200000)
    throw ApiError.badRequest('Invalid interpretation format or content exceeds 200 KB.');
  if (format === 'plain') return value;
  let depth = 0;
  const html = sanitize(value, {...options, onOpenTag() {
    if (++depth > 48) throw ApiError.badRequest('Interpretation nesting is too deep.');
  }, onCloseTag(){ depth--; }});
  const invalid = () => { throw ApiError.badRequest('Invalid interpretation table. Use up to 32 columns and 500 rows.'); };
  let text = '', count = 0;
  function visit(node, table, row) {
    if (++count > 12000) throw ApiError.badRequest('Interpretation is too complex.');
    if (node.type === 'text') text += node.data;
    const {name, attribs:a = {}} = node;
    if (name === 'table') {
      if (table) invalid();
      table = {rows:0, spans:[]};
    }
    if (['thead','tbody','tfoot','colgroup','col','caption'].includes(name) && !table) invalid();
    if (name === 'tr') {
      if (!table || row || ++table.rows > 500) invalid();
      row = {col:0};
    }
    if (name === 'td' || name === 'th') {
      if (!row || !/^[1-9]\d?$/.test(a.colspan ?? '1') || !/^[1-9]\d{0,2}$/.test(a.rowspan ?? '1')) invalid();
      while (table.spans[row.col] >= table.rows) row.col++;
      const end = row.col + Number(a.colspan || 1);
      if (end > 32 || (a.colwidth && !/^\d{1,4}(,\d{1,4}){0,31}$/.test(a.colwidth))) invalid();
      for (;row.col < end;row.col++) {
        if (table.spans[row.col] >= table.rows) invalid();
        table.spans[row.col] = table.rows + Number(a.rowspan || 1) - 1;
      }
      row = null;
    }
    for (const child of node.children || []) visit(child,table,row);
    if (name === 'tr') {
      const cols = table.spans.length;
      if (!cols || table.spans.some(end=>end<table.rows) || (table.cols && table.cols !== cols)) invalid();
      table.cols = cols;
    }
    if (name === 'table' && (!table.rows || table.spans.some(end=>end>table.rows))) invalid();
  }
  visit(parseDocument(html));
  return meaningful(text) ? html : '';
}
module.exports = {clean};
