const chai = require('chai')
const sinon = require('sinon')
const { expect } = chai

const Logger = require('../../../../server/Logger')
const abmetadataGenerator = require('../../../../server/utils/generators/abmetadataGenerator')

describe('abmetadataGenerator parseJson book dramatized', () => {
  beforeEach(() => {
    // Invalid values log warnings; keep test output clean
    sinon.stub(Logger, 'warn')
    sinon.stub(Logger, 'error')
  })

  afterEach(() => {
    sinon.restore()
  })

  it('parses dramatized boolean true', () => {
    const result = abmetadataGenerator.parseJson(JSON.stringify({ title: 'Test Book', dramatized: true }), 'book')
    expect(result.dramatized).to.be.true
  })

  it('parses dramatized boolean false', () => {
    const result = abmetadataGenerator.parseJson(JSON.stringify({ title: 'Test Book', dramatized: false }), 'book')
    expect(result.dramatized).to.be.false
  })

  it('parses dramatized string "true"/"false"', () => {
    const result = abmetadataGenerator.parseJson(JSON.stringify({ title: 'Test Book', dramatized: 'true' }), 'book')
    expect(result.dramatized).to.be.true

    const result2 = abmetadataGenerator.parseJson(JSON.stringify({ title: 'Test Book', dramatized: 'FALSE' }), 'book')
    expect(result2.dramatized).to.be.false
  })

  it('parses dramatized null as null', () => {
    const result = abmetadataGenerator.parseJson(JSON.stringify({ title: 'Test Book', dramatized: null }), 'book')
    expect(result.dramatized).to.be.null
  })

  it('drops invalid dramatized values', () => {
    const result = abmetadataGenerator.parseJson(JSON.stringify({ title: 'Test Book', dramatized: 1 }), 'book')
    expect(result).to.not.have.property('dramatized')

    const result2 = abmetadataGenerator.parseJson(JSON.stringify({ title: 'Test Book', dramatized: 'yes' }), 'book')
    expect(result2).to.not.have.property('dramatized')
  })

  it('omits dramatized when not present', () => {
    const result = abmetadataGenerator.parseJson(JSON.stringify({ title: 'Test Book' }), 'book')
    expect(result).to.not.have.property('dramatized')
  })

  it('still parses abridged alongside dramatized', () => {
    const result = abmetadataGenerator.parseJson(JSON.stringify({ title: 'Test Book', abridged: false, dramatized: true }), 'book')
    expect(result.abridged).to.be.false
    expect(result.dramatized).to.be.true
  })
})
