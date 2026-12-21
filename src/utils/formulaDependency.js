const { convert } = require('./formulaUnits');

const referenceId = (value) => String(value?.$oid || value || '');
const normalizeClinicalName = (name) => String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');

const CLINICAL_DEPENDENCY_ALIASES = {
  hb: ['hb', 'haemoglobin', 'hemoglobin', 'hbgdl'],
  rbc: ['rbc', 'rbccount', 'totalrbccount', 'redbloodcellcount'],
  hct: ['hct', 'hematocrithct', 'haematocrithct', 'hematocritvaluehct', 'packedcellvolumepcv', 'pcv', 'hematocrit'],
  tlc: ['tlc', 'totalleucocytecounttlc', 'totalleucocytecount', 'totalleukocytecounttlc', 'totalleukocytecount', 'wbccount', 'wbc', 'totalwbccount'],
  neutrophil: ['neutrophil', 'neutrophils', 'polymorphs', 'neutrophilpercentage'],
  lymphocyte: ['lymphocyte', 'lymphocytes', 'lymphocytepercentage'],
  monocyte: ['monocyte', 'monocytes', 'monocytepercentage'],
  eosinophil: ['eosinophil', 'eosinophils', 'eosinophilpercentage'],
  basophil: ['basophil', 'basophils', 'basophilpercentage'],
  anc: ['anc', 'absoluteneutrophilcount', 'absoluteneutrophilcountanc'],
  alc: ['alc', 'absolutelymphocytecount', 'absolutelymphocytecountalc'],
  pt: ['pt', 'patientpt', 'prothrombintime', 'prothrombintimept', 'patientprothrombintime'],
  patientPT: ['pt', 'patientpt', 'prothrombintime', 'prothrombintimept', 'patientprothrombintime'],
  protein: ['protein', 'totalprotein', 'serumprotein', 'totalserumprotein', 'proteintotal'],
  totalProtein: ['protein', 'totalprotein', 'serumprotein', 'totalserumprotein', 'proteintotal'],
  albumin: ['albumin', 'serumalbumin', 'salbumin'],
  serumAlbumin: ['albumin', 'serumalbumin', 'salbumin'],
  globulin: ['globulin', 'serumglobulin'],
  total: ['total', 'totalbilirubin', 'bilirubintotal', 'serumbilirubintotal'],
  totalBilirubin: ['total', 'totalbilirubin', 'bilirubintotal', 'serumbilirubintotal'],
  direct: ['direct', 'directbilirubin', 'bilirubindirect', 'conjugatedbilirubin'],
  directBilirubin: ['direct', 'directbilirubin', 'bilirubindirect', 'conjugatedbilirubin'],
  ast: ['ast', 'sgot', 'sgotast', 'aspartateaminotransferase', 'astsgot'],
  alt: ['alt', 'sgpt', 'sgptalt', 'alanineaminotransferase', 'altsgpt'],
  urea: ['urea', 'serumurea', 'bloodurea', 'ureaserum', 'ureablood'],
  serumUrea: ['urea', 'serumurea', 'bloodurea', 'ureaserum', 'ureablood'],
  bun: ['bun', 'bloodureanitrogen', 'bloodureanitrogenbun', 'bunbloodureanitrogen'],
  creatinine: ['creatinine', 'serumcreatinine', 'screatinine'],
  serumCreatinine: ['creatinine', 'serumcreatinine', 'screatinine'],
  egfr: ['egfr', 'estimatedglomerularfiltrationrate', 'egfrckdepi2021'],
  hba1c: ['hba1c', 'glycosylatedhaemoglobin', 'glycosylatedhemoglobin', 'glycatedhemoglobin', 'a1c'],
  tc: ['tc', 'totalcholesterol', 'cholesteroltotal', 'serumcholesterol'],
  totalCholesterol: ['tc', 'totalcholesterol', 'cholesteroltotal', 'serumcholesterol'],
  hdl: ['hdl', 'hdlcholesterol', 'hdlc', 'serumhdl'],
  tg: ['tg', 'triglycerides', 'triglyceride', 'serumtriglycerides'],
  triglycerides: ['tg', 'triglycerides', 'triglyceride', 'serumtriglycerides'],
  ldl: ['ldl', 'ldlcholesterol', 'ldlc', 'calculatedldlc', 'calculatedldlcholesterol', 'ldlcholesterolcalculated'],
  tibc: ['tibc', 'totalironbindingcapacity', 'totalironbindingcapacitytibc', 'tibctotalironbindingcapacity', 'serumtibc'],
  iron: ['iron', 'serumiron', 'ironserum', 'siron'],
  serumIron: ['iron', 'serumiron', 'ironserum', 'siron'],
};

function aliasesForDependency(variable, sourceName = '') {
  const baseKey = String(variable || '').replace(/Percentage$/, '');
  const list = CLINICAL_DEPENDENCY_ALIASES[variable] || CLINICAL_DEPENDENCY_ALIASES[baseKey] || [normalizeClinicalName(variable)];
  const sourceNormalized = normalizeClinicalName(sourceName);
  return sourceNormalized && !list.includes(sourceNormalized) ? [...list, sourceNormalized] : list;
}

function selectorMatches(binding, candidate) {
  if (binding.sourceType === 'master' || binding.sourceType === 'required-measurement') {
    return Boolean(referenceId(binding.masterTestId)) && referenceId(candidate.testId) === referenceId(binding.masterTestId);
  }
  return Boolean(referenceId(binding.sourceTestId) && referenceId(binding.parameterId)) &&
    referenceId(candidate.bookableTestId) === referenceId(binding.sourceTestId) &&
    referenceId(candidate.parameterDefId) === referenceId(binding.parameterId);
}

function unitIsCompatible(sourceUnit, dependency) {
  if (!dependency) return true;
  if (!dependency.requiredUnit && !sourceUnit) return true;
  try {
    convert(1, sourceUnit, dependency.requiredUnit, dependency);
    return true;
  } catch (error) {
    if (error.status !== 'INVALID_UNIT') throw error;
    return false;
  }
}

function clinicalIdentityMatches(binding, candidate, dependency = null) {
  if (!binding || binding.sourceType === 'required-measurement') return false;
  if (!['local', 'master', 'cross-service'].includes(binding.sourceType)) return false;
  const candidateName = normalizeClinicalName(candidate.testNameSnapshot || candidate.name);
  if (!candidateName) return false;
  if (binding.variable === 'ldl' && /^(?:directldl|ldldirect)|(?:measured|direct)$/.test(candidateName)) return false;
  const candidateCategory = String(candidate.categorySnapshot || candidate.category || '').toLowerCase();
  if (/\b(urine|urinary|uacr)\b/.test(candidateName + ' ' + candidateCategory) !==
      /^(urine)/i.test(String(binding.variable || ''))) {
    return false;
  }
  const aliases = aliasesForDependency(binding.variable, binding.sourceName);
  if (!aliases.includes(candidateName)) return false;
  return unitIsCompatible(candidate.unitSnapshot ?? candidate.unit, dependency);
}

function resolveDependencyCandidates(items, binding, outputRow, dependency = null, context = outputRow.specimenContext) {
  const outputId = referenceId(outputRow._id || outputRow.reportItemId);
  const exact = items.filter((item) =>
    referenceId(item._id || item.reportItemId) !== outputId &&
    selectorMatches(binding, item) &&
    (!context || !item.specimenContext || sameContext(context, item.specimenContext)) &&
    ((item.laboratoryId && outputRow.laboratoryId ? String(item.laboratoryId) === String(outputRow.laboratoryId) : true) &&
    (item.reportId && outputRow.reportId ? String(item.reportId) === String(outputRow.reportId) : true)));
  if (exact.length || !['master', 'cross-service'].includes(binding.sourceType)) return exact;

  // Fallback only when exact ID binding finds zero rows in the current report (e.g. unlinked catalogue testId)
  return items.filter((item) =>
    referenceId(item._id || item.reportItemId) !== outputId &&
    clinicalIdentityMatches(binding, item, dependency) &&
    (!context || !item.specimenContext || sameContext(context, item.specimenContext)) &&
    ((item.laboratoryId && outputRow.laboratoryId ? String(item.laboratoryId) === String(outputRow.laboratoryId) : true) &&
    (item.reportId && outputRow.reportId ? String(item.reportId) === String(outputRow.reportId) : true)));
}

function sameContext(a, b) {
  return Boolean(a && b && ['specimenId', 'specimenType', 'collectedAt', 'method'].every(
    (key) => a[key] && b[key] && String(a[key]) === String(b[key])
  ));
}

function hasBookedDependency(items, binding, outputRow, context = outputRow.specimenContext, dependency = null) {
  if (!['master', 'cross-service'].includes(binding.sourceType)) return false;
  return resolveDependencyCandidates(items, binding, outputRow, dependency, context).length > 0;
}

module.exports = { selectorMatches, sameContext, referenceId, hasBookedDependency, resolveDependencyCandidates, clinicalIdentityMatches, aliasesForDependency, normalizeClinicalName };
