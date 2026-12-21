const Joi = require('joi');
const id = Joi.string().hex().length(24);
const definition = Joi.object({
  name: Joi.string().trim().max(150).required(),
  category: Joi.string().trim().max(150).required(),
  description: Joi.string().max(1500).allow(''),
  method: Joi.string().max(500).allow(''),
  reference: Joi.string().max(500).allow(''),
  requiredContext: Joi.string().valid('collection-demographics', 'urine-specimen'),
  expression: Joi.string().trim().max(1024).required(),
  dependencies: Joi.array().max(24).items(Joi.object({
    variable: Joi.string().pattern(/^[A-Za-z_][A-Za-z_0-9]*$/).max(32).required(),
    requiredUnit: Joi.string().max(50).allow('').required(),
    conversion: Joi.string().valid('creatinine', 'urine-mass'),
    source: Joi.string().valid('constant'),
    min: Joi.number(), max: Joi.number(), exclusiveMin: Joi.boolean(),
  })).required(),
  rules: Joi.array().max(20).items(Joi.object({
    when: Joi.string().max(1024).required(),
    status: Joi.string().valid('INVALID_INPUT', 'REVIEW_REQUIRED', 'METHOD_NOT_APPLICABLE').required(),
    message: Joi.string().max(500).required(),
  })).default([]),
  outputUnit: Joi.string().max(50).allow('').required(),
  outputType: Joi.string().valid('numeric', 'category').required(),
  decimalPlaces: Joi.number().integer().min(0).max(10).required(),
}).required();
const values = Joi.object().pattern(/^[A-Za-z_][A-Za-z_0-9]*$/, Joi.alternatives().try(
  Joi.number(), Joi.string().allow(''), Joi.object({ value: Joi.number().allow(null).required(), unit: Joi.string().allow('').required() })
)).max(24);
const version = Joi.number().integer().positive();
module.exports = { id, definition, values, version };
