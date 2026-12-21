if(process.env.NODE_ENV!=='test' || !process.env.MONGODB_URI?.startsWith('mongodb://127.0.0.1:') ||
    !process.env.MONGODB_URI.includes('/partial_regression_')) throw Error('Run node tests/regression.cjs from project root');
const mongoose = require('mongoose');
async function prepareTestLab() {
  if (process.env.NODE_ENV !== 'test' || mongoose.connection.host !== '127.0.0.1' ||
      !/^partial_regression_/.test(mongoose.connection.name)) throw Error('Use node tests/regression.cjs from the project root');
  await Promise.all(Object.values(mongoose.models).map(model => model.init()));
  const lab=await require('../src/models/Laboratory').create({name:'Crown Pathology Test',code:'TEST',address:'Test'});
  const laboratoryId=lab._id;
  for(const username of ['admin','pathologist']){
    await require('../src/models/User').create({laboratoryId,name:'Test User',username,email:username+'@crownpathology.in',
      password:'crown@2026',role:username==='admin'?'administrator':'pathologist'});
  }
  const tests=await require('../src/models/Test').create(Array.from({length:12},(_,i)=>({
    laboratoryId,name:['Haemoglobin','Platelet Count'][i]||'Observation '+i,category:'Haematology',code:'OBS'+i,
    unit:i===1?'thou/mm\u00b3':'g/dL',referenceRange:i===1?'150-410':'12-15',rate:50,isActive:true
  })));
  const group=require('../src/models/TestGroup');
  await group.create({laboratoryId,name:'Haematology',code:'CBC',testNames:tests.map(t=>t.name),testIds:tests.map(t=>t._id),
    panels:[{_id:String(new mongoose.Types.ObjectId()),name:'CBC',rate:600,parameters:tests.map(t=>({
      id:String(t._id),testId:t._id,name:t.name,unit:t.unit,referenceRange:t.referenceRange}))}]});
  for(let i=1;i<6;i++)await group.create({laboratoryId,name:'Group '+i,code:'G'+i,testIds:[tests[i]._id],testNames:[tests[i].name]});
}
module.exports={prepareTestLab};
