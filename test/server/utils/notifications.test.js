const { expect } = require('chai')

const { notificationData } = require('../../../server/utils/notifications')

describe('notificationData events', () => {
  it('registers the onItemsAdded event', () => {
    const event = notificationData.events.find((e) => e.name === 'onItemsAdded')
    expect(event, 'onItemsAdded event is not registered').to.exist
    expect(event.requiresLibrary).to.be.true
    expect(event.description).to.be.a('string').and.not.empty
    expect(event.descriptionKey).to.equal('NotificationOnItemsAddedDescription')
    expect(event.variables).to.include.members(['libraryItemId', 'libraryId', 'libraryName', 'mediaType', 'title', 'authors', 'description', 'genres', 'publishedYear', 'addedAt'])
    expect(event.defaults.title).to.be.a('string').and.not.empty
    expect(event.defaults.body).to.be.a('string').and.not.empty
    expect(event.defaults.body).to.contain('{{title}}')
    expect(event.defaults.body).to.contain('{{libraryName}}')
  })

  it('provides test data for every variable of every event', () => {
    for (const event of notificationData.events) {
      expect(event.testData, `${event.name} is missing testData`).to.be.an('object')
      for (const variable of event.variables) {
        expect(event.testData, `${event.name} testData is missing "${variable}"`).to.have.property(variable)
      }
    }
  })

  it('has unique event names', () => {
    const names = notificationData.events.map((e) => e.name)
    expect(new Set(names).size).to.equal(names.length)
  })
})
