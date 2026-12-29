const { expect } = require('chai')

const Library = require('../../../server/models/Library')

describe('Library default settings', () => {
  it('should include audiobooksOnly and ebooksOnly in default book library settings', () => {
    const settings = Library.getDefaultLibrarySettingsForMediaType('book')
    expect(settings).to.have.property('audiobooksOnly', false)
    expect(settings).to.have.property('ebooksOnly', false)
  })

  it('should not include ebook settings in default podcast library settings', () => {
    const settings = Library.getDefaultLibrarySettingsForMediaType('podcast')
    expect(settings).to.not.have.property('audiobooksOnly')
    expect(settings).to.not.have.property('ebooksOnly')
  })
})
