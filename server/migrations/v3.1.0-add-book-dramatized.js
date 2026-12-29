/**
 * @typedef MigrationContext
 * @property {import('sequelize').QueryInterface} queryInterface - a Sequelize QueryInterface object.
 * @property {import('../Logger')} logger - a Logger object.
 *
 * @typedef MigrationOptions
 * @property {MigrationContext} context - an object containing the migration context.
 */

const migrationVersion = '3.1.0'
const migrationName = `${migrationVersion}-add-book-dramatized`
const loggerPrefix = `[${migrationVersion} migration]`

/**
 * This migration script adds the dramatized column to the books table.
 * The dramatized boolean flag marks a book as a dramatized (full cast)
 * production, mirroring the existing abridged flag. The column is nullable
 * with no default, matching the abridged column definition, and existing
 * rows are left NULL (read paths coerce with !!).
 *
 * @param {MigrationOptions} options - an object containing the migration context.
 * @returns {Promise<void>} - A promise that resolves when the migration is complete.
 */
async function up({ context: { queryInterface, logger } }) {
  logger.info(`${loggerPrefix} UPGRADE BEGIN: ${migrationName}`)

  if (await queryInterface.tableExists('books')) {
    const tableDescription = await queryInterface.describeTable('books')

    if (!tableDescription.dramatized) {
      logger.info(`${loggerPrefix} Adding dramatized column to books table`)
      await queryInterface.addColumn('books', 'dramatized', {
        type: queryInterface.sequelize.Sequelize.DataTypes.BOOLEAN,
        allowNull: true
      })
      logger.info(`${loggerPrefix} Added dramatized column to books table`)
    } else {
      logger.info(`${loggerPrefix} dramatized column already exists in books table`)
    }
  } else {
    logger.info(`${loggerPrefix} books table does not exist`)
  }

  logger.info(`${loggerPrefix} UPGRADE END: ${migrationName}`)
}

/**
 * This migration script removes the dramatized column from the books table.
 *
 * @param {MigrationOptions} options - an object containing the migration context.
 * @returns {Promise<void>} - A promise that resolves when the migration is complete.
 */
async function down({ context: { queryInterface, logger } }) {
  logger.info(`${loggerPrefix} DOWNGRADE BEGIN: ${migrationName}`)

  if (await queryInterface.tableExists('books')) {
    const tableDescription = await queryInterface.describeTable('books')

    if (tableDescription.dramatized) {
      logger.info(`${loggerPrefix} Removing dramatized column from books table`)
      await queryInterface.removeColumn('books', 'dramatized')
      logger.info(`${loggerPrefix} Removed dramatized column from books table`)
    } else {
      logger.info(`${loggerPrefix} dramatized column does not exist in books table`)
    }
  } else {
    logger.info(`${loggerPrefix} books table does not exist`)
  }

  logger.info(`${loggerPrefix} DOWNGRADE END: ${migrationName}`)
}

module.exports = { up, down }
