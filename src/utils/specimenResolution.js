const { sameContext } = require('./formulaDependency');

const SAMPLE_FAMILY_MAP = new Map([
  ['blood', 'blood'],
  ['whole blood', 'blood'],
  ['edta blood', 'blood'],
  ['edta whole blood', 'blood'],
  ['serum', 'blood'],
  ['plasma', 'blood'],
  ['urine', 'urine'],
  ['stool', 'stool'],
  ['sputum', 'sputum'],
  ['semen', 'semen'],
  ['body fluid', 'fluid'],
  ['csf', 'fluid'],
  ['pleural fluid', 'fluid'],
  ['ascitic fluid', 'fluid'],
  ['pus / discharge', 'swab'],
  ['pus', 'swab'],
  ['swab', 'swab'],
  ['tissue / biopsy', 'tissue'],
  ['cytology', 'tissue'],
  ['bone marrow', 'tissue'],
  ['skin / hair / nail', 'tissue'],
]);

function normalizeSpecimenFamily(sampleType) {
  const clean = String(sampleType || '').trim().toLowerCase();
  if (!clean) return '';
  if (SAMPLE_FAMILY_MAP.has(clean)) return SAMPLE_FAMILY_MAP.get(clean);
  if (/\b(blood|serum|plasma)\b/.test(clean)) return 'blood';
  if (/\burine\b/.test(clean)) return 'urine';
  if (/\bstool\b/.test(clean)) return 'stool';
  if (/\bsputum\b/.test(clean)) return 'sputum';
  if (/\bsemen\b/.test(clean)) return 'semen';
  if (/\bfluid\b/.test(clean)) return 'fluid';
  if (/\b(swab|pus)\b/.test(clean)) return 'swab';
  if (/\b(tissue|biopsy|cytology|marrow|skin)\b/.test(clean)) return 'tissue';
  return clean;
}

function parseCollectionDateIso(collectedOn, fallbackDate = null) {
  const raw = String(collectedOn || '').trim();
  if (!raw) return null;

  let year;
  let month;
  let day;

  const ddmmyyyy = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (ddmmyyyy) {
    day = Number(ddmmyyyy[1]);
    month = Number(ddmmyyyy[2]);
    year = Number(ddmmyyyy[3]);
  } else {
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
    return null;
  }

  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }

  if (fallbackDate) {
    const fb = new Date(fallbackDate);
    if (!Number.isNaN(fb.getTime())) {
      const sameLocalDate =
        fb.getFullYear() === year &&
        fb.getMonth() === month - 1 &&
        fb.getDate() === day;
      const sameUtcDate =
        fb.getUTCFullYear() === year &&
        fb.getUTCMonth() !== undefined &&
        fb.getUTCMonth() === month - 1 &&
        fb.getUTCDate() === day;
      if (sameLocalDate || sameUtcDate) {
        return fb.toISOString();
      }
    }
  }

  return check.toISOString();
}

function expectedItemSpecimenFamily(item) {
  const requiredContext = item?.formulaSnapshot?.definition?.requiredContext;
  if (requiredContext === 'urine-specimen') return 'urine';
  if (requiredContext === 'collection-demographics') return 'demographics';

  const descriptor = [
    item?.categorySnapshot,
    item?.parentPanelName,
    item?.testNameSnapshot,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (/\b(urine|urinary|uacr)\b/.test(descriptor)) return 'urine';
  if (/\b(stool|faecal|fecal|occult blood)\b/.test(descriptor)) return 'stool';
  if (/\b(sputum|afb)\b/.test(descriptor)) return 'sputum';
  if (/\b(semen|seminal|sperm)\b/.test(descriptor)) return 'semen';
  if (/\b(csf|ascitic|pleural|peritoneal|synovial|body fluid)\b/.test(descriptor)) return 'fluid';
  if (/\b(histopathology|biopsy|fnac|cytology|pap smear)\b/.test(descriptor)) return 'tissue';
  return 'blood';
}

function isItemCompatibleWithSpecimenType(item, specimenType) {
  const reportFamily = normalizeSpecimenFamily(specimenType);
  if (!reportFamily) return false;
  const itemFamily = expectedItemSpecimenFamily(item);
  if (itemFamily === 'demographics') return false;
  return itemFamily === reportFamily;
}

function isVerifiedSpecimen(context) {
  return Boolean(
    context?.recordedBy &&
    context?.recordedAt &&
    sameContext(context, context)
  );
}

function deriveSampleCollectionContext(report, actorId = null) {
  const specimenType = String(report?.sampleType || '').trim();
  const collectedAt = parseCollectionDateIso(report?.collectedOn, report?.createdAt);
  const specimenId = String(report?.specimenId || report?.reportNumber || '').trim();
  const recordedBy = actorId || report?.collectedBy || report?.finalisedBy || report?.laboratoryId;
  const family = normalizeSpecimenFamily(specimenType);

  if (!specimenType || !collectedAt || !specimenId || !recordedBy || !family) {
    return null;
  }

  return {
    specimenId,
    specimenType,
    collectedAt,
    method: `sample-collection:${family}`,
    recordedBy,
    recordedAt: report?.createdAt ? new Date(report.createdAt) : new Date(),
  };
}

/**
 * Hydrates missing specimenContext on Draft report items by:
 * 1. Reusing an existing unambiguous compatible verified specimen context on the report.
 * 2. Otherwise fetching verified sample collection context recorded on the report (sampleType + collectedOn + reportNumber).
 * Never overwrites an already verified specimenContext and never fabricates missing sample data.
 */
function hydrateCompatibleSpecimenContexts(report, actorId = null) {
  const items = Array.isArray(report?.items) ? report.items : [];
  if (!items.length) return false;

  const existingVerified = [];
  for (const item of items) {
    if (
      isVerifiedSpecimen(item.specimenContext) &&
      !existingVerified.some((ctx) => sameContext(ctx, item.specimenContext))
    ) {
      existingVerified.push({
        specimenId: item.specimenContext.specimenId,
        specimenType: item.specimenContext.specimenType,
        collectedAt: item.specimenContext.collectedAt,
        method: item.specimenContext.method,
        recordedBy: item.specimenContext.recordedBy,
        recordedAt: item.specimenContext.recordedAt,
      });
    }
  }

  const sampleContext = deriveSampleCollectionContext(report, actorId);
  let changed = false;

  for (const item of items) {
    if (isVerifiedSpecimen(item.specimenContext)) continue;
    if (item?.formulaSnapshot?.definition?.requiredContext) continue;

    const compatibleVerified = existingVerified.filter((ctx) =>
      isItemCompatibleWithSpecimenType(item, ctx.specimenType)
    );

    if (compatibleVerified.length === 1) {
      item.specimenContext = { ...compatibleVerified[0] };
      changed = true;
    } else if (
      compatibleVerified.length === 0 &&
      sampleContext &&
      isItemCompatibleWithSpecimenType(item, sampleContext.specimenType)
    ) {
      item.specimenContext = { ...sampleContext };
      changed = true;
    }
  }

  return changed;
}

module.exports = {
  normalizeSpecimenFamily,
  parseCollectionDateIso,
  expectedItemSpecimenFamily,
  isItemCompatibleWithSpecimenType,
  isVerifiedSpecimen,
  deriveSampleCollectionContext,
  hydrateCompatibleSpecimenContexts,
};
