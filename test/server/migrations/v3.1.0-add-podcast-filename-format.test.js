const { expect } = require('chai')
const sinon = require('sinon')
const { up, down } = require('../../../server/migrations/v3.1.0-add-podcast-filename-format')
const { Sequelize } = require('sequelize')
const Logger = require('../../../server/Logger')

describe('v3.1.0-add-podcast-filename-format', () => {
  let sequelize
  let queryInterface
  let loggerInfoStub

  beforeEach(() => {
    sequelize = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false })
    queryInterface = sequelize.getQueryInterface()
    loggerInfoStub = sinon.stub(Logger, 'info')
  })

  afterEach(() => {
    sinon.restore()
  })

  async function createPodcastsTable() {
    await queryInterface.createTable('podcasts', {
      id: {
        type: Sequelize.DataTypes.UUID,
        primaryKey: true
      },
      title: {
        type: Sequelize.DataTypes.STRING
      },
      feedURL: {
        type: Sequelize.DataTypes.STRING
      }
    })
  }

  describe('up', () => {
    it('should add filenameFormat column to podcasts table', async () => {
      await createPodcastsTable()

      await up({ context: { queryInterface, logger: Logger } })

      expect(loggerInfoStub.callCount).to.equal(3)
      expect(loggerInfoStub.getCall(0).calledWith(sinon.match('UPGRADE BEGIN: 3.1.0-add-podcast-filename-format'))).to.be.true
      expect(loggerInfoStub.getCall(1).calledWith(sinon.match('Adding filenameFormat column to podcasts table'))).to.be.true
      expect(loggerInfoStub.getCall(2).calledWith(sinon.match('UPGRADE END: 3.1.0-add-podcast-filename-format'))).to.be.true

      const tableDescription = await queryInterface.describeTable('podcasts')
      expect(tableDescription.filenameFormat).to.deep.equal({
        type: 'VARCHAR(255)',
        allowNull: false,
        defaultValue: '',
        primaryKey: false,
        unique: false
      })
    })

    it('should be idempotent', async () => {
      await createPodcastsTable()

      await up({ context: { queryInterface, logger: Logger } })
      await up({ context: { queryInterface, logger: Logger } })

      expect(loggerInfoStub.callCount).to.equal(6)
      expect(loggerInfoStub.getCall(3).calledWith(sinon.match('UPGRADE BEGIN: 3.1.0-add-podcast-filename-format'))).to.be.true
      expect(loggerInfoStub.getCall(4).calledWith(sinon.match('filenameFormat column already exists in podcasts table'))).to.be.true
      expect(loggerInfoStub.getCall(5).calledWith(sinon.match('UPGRADE END: 3.1.0-add-podcast-filename-format'))).to.be.true

      const tableDescription = await queryInterface.describeTable('podcasts')
      expect(tableDescription.filenameFormat).to.deep.equal({
        type: 'VARCHAR(255)',
        allowNull: false,
        defaultValue: '',
        primaryKey: false,
        unique: false
      })
    })

    it('should do nothing when podcasts table does not exist', async () => {
      await up({ context: { queryInterface, logger: Logger } })

      expect(loggerInfoStub.callCount).to.equal(3)
      expect(loggerInfoStub.getCall(0).calledWith(sinon.match('UPGRADE BEGIN: 3.1.0-add-podcast-filename-format'))).to.be.true
      expect(loggerInfoStub.getCall(1).calledWith(sinon.match('podcasts table does not exist'))).to.be.true
      expect(loggerInfoStub.getCall(2).calledWith(sinon.match('UPGRADE END: 3.1.0-add-podcast-filename-format'))).to.be.true

      expect(await queryInterface.showAllTables()).not.to.include('podcasts')
    })
  })

  describe('down', () => {
    it('should remove filenameFormat column from podcasts table', async () => {
      await createPodcastsTable()
      await up({ context: { queryInterface, logger: Logger } })

      await down({ context: { queryInterface, logger: Logger } })

      expect(loggerInfoStub.callCount).to.equal(6)
      expect(loggerInfoStub.getCall(3).calledWith(sinon.match('DOWNGRADE BEGIN: 3.1.0-add-podcast-filename-format'))).to.be.true
      expect(loggerInfoStub.getCall(4).calledWith(sinon.match('Removing filenameFormat column from podcasts table'))).to.be.true
      expect(loggerInfoStub.getCall(5).calledWith(sinon.match('DOWNGRADE END: 3.1.0-add-podcast-filename-format'))).to.be.true

      const tableDescription = await queryInterface.describeTable('podcasts')
      expect(tableDescription.filenameFormat).to.not.exist
    })

    it('should be idempotent', async () => {
      await createPodcastsTable()
      await up({ context: { queryInterface, logger: Logger } })

      await down({ context: { queryInterface, logger: Logger } })
      await down({ context: { queryInterface, logger: Logger } })

      expect(loggerInfoStub.callCount).to.equal(9)
      // first down removes the column
      expect(loggerInfoStub.getCall(3).calledWith(sinon.match('DOWNGRADE BEGIN: 3.1.0-add-podcast-filename-format'))).to.be.true
      expect(loggerInfoStub.getCall(4).calledWith(sinon.match('Removing filenameFormat column from podcasts table'))).to.be.true
      expect(loggerInfoStub.getCall(5).calledWith(sinon.match('DOWNGRADE END: 3.1.0-add-podcast-filename-format'))).to.be.true
      // second down finds no column and logs accordingly
      expect(loggerInfoStub.getCall(6).calledWith(sinon.match('DOWNGRADE BEGIN: 3.1.0-add-podcast-filename-format'))).to.be.true
      expect(loggerInfoStub.getCall(7).calledWith(sinon.match('filenameFormat column does not exist in podcasts table'))).to.be.true
      expect(loggerInfoStub.getCall(8).calledWith(sinon.match('DOWNGRADE END: 3.1.0-add-podcast-filename-format'))).to.be.true

      const tableDescription = await queryInterface.describeTable('podcasts')
      expect(tableDescription.filenameFormat).to.not.exist
    })

    it('should do nothing when podcasts table does not exist', async () => {
      await down({ context: { queryInterface, logger: Logger } })

      expect(loggerInfoStub.callCount).to.equal(3)
      expect(loggerInfoStub.getCall(0).calledWith(sinon.match('DOWNGRADE BEGIN: 3.1.0-add-podcast-filename-format'))).to.be.true
      expect(loggerInfoStub.getCall(1).calledWith(sinon.match('podcasts table does not exist'))).to.be.true
      expect(loggerInfoStub.getCall(2).calledWith(sinon.match('DOWNGRADE END: 3.1.0-add-podcast-filename-format'))).to.be.true

      expect(await queryInterface.showAllTables()).not.to.include('podcasts')
    })
  })
})
