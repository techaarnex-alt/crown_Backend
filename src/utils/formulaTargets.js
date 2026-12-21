// Display aliases identify candidate outputs. Clinical assignments still use parameter IDs.
const aliases = {
  mcv: ['Mean Corpuscular Volume MCV'],
  mch: ['Mean Cell Haemoglobin MCH', 'Mean Corpuscular Hemoglobin MCH'],
  mchc: ['Mean Cell Haemoglobin CON MCHC', 'Mean Corpuscular Hemoglobin Concentration MCHC'],
  anc: ['Absolute Neutrophil Count'],
  alc: ['Absolute Lymphocyte Count'],
  aec: ['Absolute Eosinophil Count', 'Absolute Eosinophil Count (AEC)'],
  amc: ['Absolute Monocyte Count'],
  abc: ['Absolute Basophil Count'],
  nlr: ['Neutrophil Lymphocyte Ratio', 'Neutrophil to Lymphocyte Ratio'],
  inr: ['International Normalized Ratio', 'International Normalised Ratio'],
  globulin: ['Serum Globulin'],
  'indirect-bilirubin': ['Bilirubin Indirect'],
  'ag-ratio': ['A/G Ratio', 'Albumin Globulin Ratio'],
  'ast-alt': ['AST/ALT Ratio', 'SGOT/SGPT Ratio'],
  bun: ['Blood Urea Nitrogen', 'Blood Urea Nitrogen BUN', 'BUN Blood Urea Nitrogen'],
  'urea-creatinine': ['Urea/Creatinine Ratio'],
  'bun-creatinine': ['BUN/Creatinine Ratio'],
  egfr: ['Estimated Glomerular Filtration Rate', 'eGFR CKD-EPI 2021'],
  'egfr-category': ['eGFR Stage'],
  eag: ['Estimated Average Glucose', 'Estimated Average Glucose eAG'],
  uacr: ['Urine Albumin Creatinine Ratio', 'Urinary Albumin Creatinine Ratio', 'Urine ACR'],
  'urine-albumin-24h': ['24 Hour Urinary Albumin', 'Urine Albumin 24 Hours'],
  ldl: ['Calculated LDL-C', 'Calculated LDL Cholesterol', 'LDL Cholesterol Calculated'],
  vldl: ['VLDL-C', 'VLDL Cholesterol', 'Estimated VLDL-C'],
  'ldl-hdl': ['LDL/HDL Ratio'],
  'tc-hdl': ['TC/HDL Ratio', 'Total Cholesterol/HDL Ratio'],
  'tg-hdl': ['TG/HDL Ratio', 'Triglycerides/HDL Ratio'],
  'non-hdl': ['Non-HDL Cholesterol'],
  uibc: ['Unsaturated Iron Binding Capacity'],
  'transferrin-saturation': ['Transferrin Saturation Percent', 'Iron Saturation', 'TSAT', 'Transferrin Saturation (TSAT)'],
};
const normalize = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');

function matchFormulaTarget(name, entries) {
  const target = normalize(name);
  if (!target || /^(?:directldl|ldldirect)|(?:measured|direct)$/.test(target)) return null;
  const matches = entries.filter(({ key, definition }) => {
    const names = key === 'ldl' ? aliases.ldl : [key, definition.name, ...(aliases[key] || [])];
    return names.some((candidate) => normalize(candidate) === target);
  });
  return matches.length === 1 ? matches[0] : null;
}

module.exports = { matchFormulaTarget };
