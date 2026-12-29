const chai = require('chai')
const { expect } = chai

const libraryItemsBookFilters = require('../../../../server/utils/queries/libraryItemsBookFilters')

describe('libraryItemsBookFilters getMediaGroupQuery', () => {
  describe('abridged group', () => {
    it('filters books with abridged = true regardless of value', () => {
      const { mediaWhere, replacements } = libraryItemsBookFilters.getMediaGroupQuery('abridged', '')
      expect(mediaWhere).to.deep.equal({ abridged: true })
      expect(replacements).to.deep.equal({})
    })
  })

  describe('dramatized group', () => {
    it('filters books with dramatized = true regardless of value', () => {
      const { mediaWhere, replacements } = libraryItemsBookFilters.getMediaGroupQuery('dramatized', '')
      expect(mediaWhere).to.deep.equal({ dramatized: true })
      expect(replacements).to.deep.equal({})
    })

    it('mirrors abridged value semantics for any value suffix', () => {
      const withValue = libraryItemsBookFilters.getMediaGroupQuery('dramatized', 'true')
      const abridgedWithValue = libraryItemsBookFilters.getMediaGroupQuery('abridged', 'true')
      expect(withValue.mediaWhere).to.deep.equal({ dramatized: true })
      expect(abridgedWithValue.mediaWhere).to.deep.equal({ abridged: true })
    })
  })
})
