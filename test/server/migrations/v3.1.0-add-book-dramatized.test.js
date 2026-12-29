const chai = require('chai')
const sinon = require('sinon')
const { expect } = chai

const { DataTypes } = require('sequelize')

const { up, down } = require('../../../server/migrations/v3.1.0-add-book-dramatized')

describe('Migration v3.1.0-add-book-dramatized', () => {
  let queryInterface, logger

  beforeEach(() => {
    queryInterface = {
      addColumn: sinon.stub().resolves(),
      removeColumn: sinon.stub().resolves(),
      tableExists: sinon.stub().resolves(true),
      describeTable: sinon.stub().resolves({ dramatized: undefined }),
      sequelize: {
        Sequelize: {
          DataTypes: {
            BOOLEAN: DataTypes.BOOLEAN
          }
        }
      }
    }

    logger = {
      info: sinon.stub(),
      error: sinon.stub()
    }
  })

  describe('up', () => {
    it('should add the dramatized column to the books table', async () => {
      await up({ context: { queryInterface, logger } })

      expect(queryInterface.addColumn.calledOnce).to.be.true
      expect(
        queryInterface.addColumn.calledWith('books', 'dramatized', {
          type: DataTypes.BOOLEAN,
          allowNull: true
        })
      ).to.be.true

      expect(logger.info.calledWith('[3.1.0 migration] UPGRADE BEGIN: 3.1.0-add-book-dramatized')).to.be.true
      expect(logger.info.calledWith('[3.1.0 migration] Adding dramatized column to books table')).to.be.true
      expect(logger.info.calledWith('[3.1.0 migration] Added dramatized column to books table')).to.be.true
      expect(logger.info.calledWith('[3.1.0 migration] UPGRADE END: 3.1.0-add-book-dramatized')).to.be.true
    })

    it('should not add the column when it already exists', async () => {
      queryInterface.describeTable.resolves({ dramatized: true })

      await up({ context: { queryInterface, logger } })

      expect(queryInterface.addColumn.called).to.be.false
      expect(logger.info.calledWith('[3.1.0 migration] dramatized column already exists in books table')).to.be.true
    })

    it('should not throw when the books table does not exist', async () => {
      queryInterface.tableExists.resolves(false)

      await up({ context: { queryInterface, logger } })

      expect(queryInterface.addColumn.called).to.be.false
      expect(logger.info.calledWith('[3.1.0 migration] books table does not exist')).to.be.true
    })
  })

  describe('down', () => {
    it('should remove the dramatized column from the books table', async () => {
      queryInterface.describeTable.resolves({ dramatized: true })

      await down({ context: { queryInterface, logger } })

      expect(queryInterface.removeColumn.calledOnce).to.be.true
      expect(queryInterface.removeColumn.calledWith('books', 'dramatized')).to.be.true

      expect(logger.info.calledWith('[3.1.0 migration] DOWNGRADE BEGIN: 3.1.0-add-book-dramatized')).to.be.true
      expect(logger.info.calledWith('[3.1.0 migration] Removing dramatized column from books table')).to.be.true
      expect(logger.info.calledWith('[3.1.0 migration] Removed dramatized column from books table')).to.be.true
      expect(logger.info.calledWith('[3.1.0 migration] DOWNGRADE END: 3.1.0-add-book-dramatized')).to.be.true
    })

    it('should not remove the column when it does not exist', async () => {
      await down({ context: { queryInterface, logger } })

      expect(queryInterface.removeColumn.called).to.be.false
      expect(logger.info.calledWith('[3.1.0 migration] dramatized column does not exist in books table')).to.be.true
    })
  })
})
