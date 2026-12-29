/**
 * @typedef MigrationContext
 * @property {import('sequelize').QueryInterface} queryInterface - a Sequelize QueryInterface object.
 * @property {import('../Logger')} logger - a Logger object.
 *
 * @typedef MigrationOptions
 * @property {MigrationContext} context - an object containing the migration context.
 */

const migrationVersion = '3.1.0'
const migrationName = `${migrationVersion}-add-subtitle-files`
const loggerPrefix = `[${migrationVersion} migration]`

/**
 * This migration script adds the subtitleFiles column to the books table.
 * Subtitle sidecar files (srt/vtt) next to a book's audio files are attached
 * to the book by the library scanner and stored in this column.
 *
 * @param {MigrationOptions} options - an object containing the migration context.
 * @returns {Promise<void>} - A promise that resolves when the migration is complete.
 */
async function up({ context: { queryInterface, logger } }) {
  logger.info(`${loggerPrefix} UPGRADE BEGIN: ${migrationName}`)

  if (await queryInterface.tableExists('books')) {
    const tableDescription = await queryInterface.describeTable('books')

    if (!tableDescription.subtitleFiles) {
      logger.info(`${loggerPrefix} Adding subtitleFiles column to books table`)
      await queryInterface.addColumn('books', 'subtitleFiles', {
        type: queryInterface.sequelize.Sequelize.DataTypes.JSON,
        allowNull: true
      })
    } else {
      logger.info(`${loggerPrefix} subtitleFiles column already exists in books table`)
    }
  } else {
    logger.info(`${loggerPrefix} books table does not exist`)
  }

  logger.info(`${loggerPrefix} UPGRADE END: ${migrationName}`)
}

/**
 * This migration script removes the subtitleFiles column from the books table.
 *
 * @param {MigrationOptions} options - an object containing the migration context.
 * @returns {Promise<void>} - A promise that resolves when the migration is complete.
 */
async function down({ context: { queryInterface, logger } }) {
  logger.info(`${loggerPrefix} DOWNGRADE BEGIN: ${migrationName}`)

  if (await queryInterface.tableExists('books')) {
    const tableDescription = await queryInterface.describeTable('books')

    if (tableDescription.subtitleFiles) {
      logger.info(`${loggerPrefix} Removing subtitleFiles column from books table`)
      await queryInterface.removeColumn('books', 'subtitleFiles')
    } else {
      logger.info(`${loggerPrefix} subtitleFiles column does not exist in books table`)
    }
  } else {
    logger.info(`${loggerPrefix} books table does not exist`)
  }

  logger.info(`${loggerPrefix} DOWNGRADE END: ${migrationName}`)
}

module.exports = { up, down }
