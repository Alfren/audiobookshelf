/**
 * @typedef MigrationContext
 * @property {import('sequelize').QueryInterface} queryInterface - a Sequelize QueryInterface object.
 * @property {import('../Logger')} logger - a Logger object.
 *
 * @typedef MigrationOptions
 * @property {MigrationContext} context - an object containing the migration context.
 */

const migrationVersion = '3.1.0'
const migrationName = `${migrationVersion}-add-podcast-auto-download-exclude`
const loggerPrefix = `[${migrationVersion} migration]`

/**
 * This migration script adds an autoDownloadExclude column to the podcasts table.
 * The column stores newline-separated exclusion keywords used to prevent matching
 * episodes from being auto-downloaded. An empty string means no exclusions
 * (existing behavior).
 *
 * @param {MigrationOptions} options - an object containing the migration context.
 * @returns {Promise<void>} - A promise that resolves when the migration is complete.
 */
async function up({ context: { queryInterface, logger } }) {
  logger.info(`${loggerPrefix} UPGRADE BEGIN: ${migrationName}`)

  if (await queryInterface.tableExists('podcasts')) {
    const tableDescription = await queryInterface.describeTable('podcasts')

    if (!tableDescription.autoDownloadExclude) {
      logger.info(`${loggerPrefix} Adding autoDownloadExclude column to podcasts table`)
      await queryInterface.addColumn('podcasts', 'autoDownloadExclude', {
        type: queryInterface.sequelize.Sequelize.DataTypes.TEXT,
        allowNull: false,
        defaultValue: ''
      })
    } else {
      logger.info(`${loggerPrefix} autoDownloadExclude column already exists in podcasts table`)
    }
  } else {
    logger.info(`${loggerPrefix} podcasts table does not exist`)
  }

  logger.info(`${loggerPrefix} UPGRADE END: ${migrationName}`)
}

/**
 * This migration script removes the autoDownloadExclude column from the podcasts table.
 *
 * @param {MigrationOptions} options - an object containing the migration context.
 * @returns {Promise<void>} - A promise that resolves when the migration is complete.
 */
async function down({ context: { queryInterface, logger } }) {
  logger.info(`${loggerPrefix} DOWNGRADE BEGIN: ${migrationName}`)

  if (await queryInterface.tableExists('podcasts')) {
    const tableDescription = await queryInterface.describeTable('podcasts')

    if (tableDescription.autoDownloadExclude) {
      logger.info(`${loggerPrefix} Removing autoDownloadExclude column from podcasts table`)
      await queryInterface.removeColumn('podcasts', 'autoDownloadExclude')
    } else {
      logger.info(`${loggerPrefix} autoDownloadExclude column does not exist in podcasts table`)
    }
  } else {
    logger.info(`${loggerPrefix} podcasts table does not exist`)
  }

  logger.info(`${loggerPrefix} DOWNGRADE END: ${migrationName}`)
}

module.exports = { up, down }
