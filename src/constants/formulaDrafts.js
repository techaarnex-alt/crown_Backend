// Draft specifications. Clinical parameter bindings must be reviewed for each laboratory.
const definitions = [
  ["mcv","MCV","hct*10/rbc","hct:% rbc:million/uL","fL",[30,4],75,1],
  ["mch","MCH","hb*10/rbc","hb:g/dL rbc:million/uL","pg",[10,4],25,1],
  ["mchc","MCHC","hb*100/hct","hb:g/dL hct:%","g/dL",[10,30],33.33,2],
  ["anc","ANC","tlc*neutrophil/100","tlc:cells/uL neutrophil:%","cells/uL",[5000,20],1000,0],
  ["alc","ALC","tlc*lymphocyte/100","tlc:cells/uL lymphocyte:%","cells/uL",[5000,30],1500,0],
  ["aec","AEC","tlc*eosinophil/100","tlc:cells/uL eosinophil:%","cells/uL",[5000,5],250,0],
  ["amc","AMC","tlc*monocyte/100","tlc:cells/uL monocyte:%","cells/uL",[5000,3],150,0],
  ["abc","ABC","tlc*basophil/100","tlc:cells/uL basophil:%","cells/uL",[5000,1],50,0],
  ["nlr","NLR","anc/alc","anc:cells/uL alc:cells/uL","",[1000,1500],0.6667,4],
  ["inr","INR","pow(pt/mnpt,isi)","pt:s mnpt:s isi:","",[18,12,2],2.25,2],
  ["globulin","Globulin","protein-albumin","protein:g/dL albumin:g/dL","g/dL",[7.2,4.2],3,2],
  ["indirect-bilirubin","Indirect Bilirubin","total-direct","total:mg/dL direct:mg/dL","mg/dL",[1.2,0.3],0.9,2],
  ["ag-ratio","A/G Ratio","albumin/globulin","albumin:g/dL globulin:g/dL","",[4.2,3],1.4,2],
  ["ast-alt","AST/ALT","ast/alt","ast:U/L alt:U/L","",[30,25],1.2,2],
  ["bun","BUN","urea*0.467","urea:mg/dL","mg/dL",[40],18.68,2],
  ["urea-creatinine","Urea/Creatinine","urea/creatinine","urea:mg/dL creatinine:mg/dL","",[40,1],40,2],
  ["bun-creatinine","BUN/Creatinine","bun/creatinine","bun:mg/dL creatinine:mg/dL","",[18.68,1],18.68,2],
  ["egfr","eGFR","142*pow(min(creatinine/if(female==1,0.7,0.9),1),if(female==1,-0.241,-0.302))*pow(max(creatinine/if(female==1,0.7,0.9),1),-1.200)*pow(0.9938,age)*if(female==1,1.012,1)","creatinine:mg/dL age:years female:","mL/min/1.73 m2",[0.9,18,0],127,0],
  ["egfr-category","eGFR Category","if(egfr>=90,\"G1\",if(egfr>=60,\"G2\",if(egfr>=45,\"G3a\",if(egfr>=30,\"G3b\",if(egfr>=15,\"G4\",\"G5\")))))","egfr:mL/min/1.73_m2","",[52],"G3a",0],
  ["eag","Estimated Average Glucose","28.7*hba1c-46.7","hba1c:%","mg/dL",[7],154.2,1],
  ["uacr","UACR","albumin/creatinine*100","albumin:mg/L creatinine:mg/dL","mg/g",[30,100],30,2],
  ["urine-albumin-24h","24-hour Urinary Albumin","albumin*volume/1000","albumin:mg/L volume:mL","mg/24 h",[30,1500],45,2],
  ["ldl","Calculated LDL-C","tc-hdl-tg/5","tc:mg/dL hdl:mg/dL tg:mg/dL","mg/dL",[200,50,150],120,2],
  ["vldl","Estimated VLDL-C","tg/5","tg:mg/dL","mg/dL",[150],30,2],
  ["ldl-hdl","LDL/HDL","ldl/hdl","ldl:mg/dL hdl:mg/dL","",[120,50],2.4,2],
  ["tc-hdl","TC/HDL","tc/hdl","tc:mg/dL hdl:mg/dL","",[200,50],4,2],
  ["tg-hdl","TG/HDL","tg/hdl","tg:mg/dL hdl:mg/dL","",[150,50],3,2],
  ["non-hdl","Non-HDL Cholesterol","tc-hdl","tc:mg/dL hdl:mg/dL","mg/dL",[200,50],150,2],
  ["uibc","UIBC","tibc-iron","tibc:ug/dL iron:ug/dL","ug/dL",[300,90],210,2],
  ["transferrin-saturation","Transferrin Saturation","iron/tibc*100","iron:ug/dL tibc:ug/dL","%",[90,300],30,2],
];

module.exports = definitions.map(([key, name, expression, inputs, outputUnit, values, expected, decimalPlaces], index) => {
  const dependencies = inputs.split(' ').map((input) => {
    const [variable, unit] = input.split(':');
    const conversion = ['uacr', 'urine-albumin-24h'].includes(key) && ['albumin', 'creatinine'].includes(variable)
      ? 'urine-mass' : key === 'egfr' && variable === 'creatinine' ? 'creatinine' : undefined;
      const min = key === 'egfr' && variable === 'age' ? 18 : 0;
    const max = variable === 'female' ? 1 : unit === '%' ? 100 : undefined;
    return { variable, conversion, min, max, source: ['mnpt', 'isi'].includes(variable) ? 'constant' : undefined,
      exclusiveMin: key === 'egfr' && variable === 'creatinine', requiredUnit: unit.replaceAll('_', ' ') };
  });
  const category = index < 10 ? 'Haematology' : index < 14 ? 'Liver Function'
    : index < 19 ? 'Kidney Function' : index < 20 ? 'Diabetes'
      : index < 22 ? 'Urine Investigations' : index < 28 ? 'Lipid Profile' : 'Iron Profile';
  const rules = [];
  const addRule = (when, message, status = 'REVIEW_REQUIRED') => rules.push({ when, message, status });
  if (['ldl', 'vldl'].includes(key)) addRule('tg>=400', 'Requires TG below 400 mg/dL.', 'METHOD_NOT_APPLICABLE');
  if (key === 'egfr') addRule('if(female==1,0==1,female!=0)', 'Sex coefficient must be 0 or 1.', 'INVALID_INPUT');
  if (key === 'globulin') addRule('albumin>protein', 'Albumin exceeds total protein.');
  if (key === 'indirect-bilirubin') addRule('direct>total', 'Direct bilirubin exceeds total bilirubin.');
  if (['ldl', 'non-hdl'].includes(key)) addRule('hdl>tc', 'HDL exceeds total cholesterol.');
  if (['uibc', 'transferrin-saturation'].includes(key)) addRule('iron>tibc', 'Iron exceeds TIBC.');
  if (key === 'ldl') addRule('tc-hdl-tg/5<0', 'Calculated LDL-C is negative.');
  const reference = key === 'inr' ? 'https://www.who.int/publications/m/item/annex-6-trs-no-979'
    : key === 'egfr' ? 'https://www.niddk.nih.gov/research-funding/research-programs/kidney-clinical-research-epidemiology/laboratory/glomerular-filtration-rate-equations/adults'
    : key === 'egfr-category' ? 'https://kdigo.org/wp-content/uploads/2024/03/KDIGO-2024-CKD-Guideline.pdf'
    : key === 'eag' ? 'https://pmc.ncbi.nlm.nih.gov/articles/PMC2742903/'
    : key === 'uacr' ? 'https://www.niddk.nih.gov/health-information/professionals/clinical-tools-patient-management/kidney-disease/identify-manage-patients/evaluate-ckd/assess-urine-albumin'
    : ['ldl', 'vldl'].includes(key) ? 'https://pubmed.ncbi.nlm.nih.gov/4337382/'
    : key === 'transferrin-saturation' ? 'https://www.mayocliniclabs.com/test-catalog/overview/621385'
    : 'Laboratory-approved SOP required';
  const method = key === 'egfr' ? 'CKD-EPI 2021 adult creatinine'
    : ['ldl', 'vldl'].includes(key) ? 'Friedewald, mg/dL, TG below 400'
    : 'Verify specimen, method applicability, and reporting limits during approval';
  return { key, name, expression, dependencies, outputUnit, decimalPlaces, category, rules, reference, method,
    requiredContext: key === 'egfr' ? 'collection-demographics' : ['uacr', 'urine-albumin-24h'].includes(key) ? 'urine-specimen' : undefined,
    outputType: typeof expected === 'string' ? 'category' : 'numeric',
    sample: { values: Object.fromEntries(dependencies.map(({ variable }, i) => [variable, values[i]])), expected },
  };
});
