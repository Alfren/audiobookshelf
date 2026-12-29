const { expect } = require('chai')
const sinon = require('sinon')
const { Sequelize } = require('sequelize')
const { up, down } = require('../../../server/migrations/v3.1.0-add-subtitle-files')
const Logger = require('../../../server/Logger')

describe('v3.1.0-add-subtitle-files', () => {
  let sequelize
  let queryInterface
  let loggerInfoStub

  beforeEach(async () => {
    sequelize = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false })
    queryInterface = sequelize.getQueryInterface()
    loggerInfoStub = sinon.stub(Logger, 'info')
  })

  afterEach(() => {
    sinon.restore()
  })

  async function createBooksTable() {
    await queryInterface.createTable('books', {
      id: {
        type: Sequelize.DataTypes.UUID,
        primaryKey: true
      },
      title: {
        type: Sequelize.DataTypes.STRING
      }
    })
  }

  describe('up', () => {
    it('should add subtitleFiles column to books table', async () => {
      await createBooksTable()

      await up({ context: { queryInterface, logger: Logger } })

      const tableDescription = await queryInterface.describeTable('books')
      expect(tableDescription.subtitleFiles).to.exist
      expect(tableDescription.subtitleFiles.allowNull).to.be.true
    })

    it('should be idempotent', async () => {
      await createBooksTable()

      await up({ context: { queryInterface, logger: Logger } })
      await up({ context: { queryInterface, logger: Logger } })

      const tableDescription = await queryInterface.describeTable('books')
      expect(tableDescription.subtitleFiles).to.exist
    })

    it('should do nothing when books table does not exist', async () => {
      await up({ context: { queryInterface, logger: Logger } })

      expect(await queryInterface.showAllTables()).not.to.include('books')
    })
  })

  describe('down', () => {
    it('should remove subtitleFiles column from books table', async () => {
      await createBooksTable()
      await up({ context: { queryInterface, logger: Logger } })

      await down({ context: { queryInterface, logger: Logger } })

      const tableDescription = await queryInterface.describeTable('books')
      expect(tableDescription.subtitleFiles).to.not.exist
    })

    it('should be idempotent', async () => {
      await createBooksTable()
      await up({ context: { queryInterface, logger: Logger } })

      await down({ context: { queryInterface, logger: Logger } })
      await down({ context: { queryInterface, logger: Logger } })

      const tableDescription = await queryInterface.describeTable('books')
      expect(tableDescription.subtitleFiles).to.not.exist
    })

    it('should do nothing when books table does not exist', async () => {
      await down({ context: { queryInterface, logger: Logger } })

      expect(await queryInterface.showAllTables()).not.to.include('books')
    })
  })
})
