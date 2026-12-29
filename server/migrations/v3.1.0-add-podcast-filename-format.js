/**
 * @typedef MigrationContext
 * @property {import('sequelize').QueryInterface} queryInterface - a Sequelize QueryInterface object.
 * @property {import('../Logger')} logger - a Logger object.
 *
 * @typedef MigrationOptions
 * @property {MigrationContext} context - an object containing the migration context.
 */

const migrationVersion = '3.1.0'
const migrationName = `${migrationVersion}-add-podcast-filename-format`
const loggerPrefix = `[${migrationVersion} migration]`

/**
 * This migration script adds a filenameFormat column to the podcasts table.
 * The column holds a configurable per-podcast filename format (e.g. "%S - %E - %T")
 * applied when downloading episodes. An empty string means the episode title is
 * used as the filename, which is the default behavior.
 *
 * @param {MigrationOptions} options - an object containing the migration context.
 * @returns {Promise<void>} - A promise that resolves when the migration is complete.
 */
async function up({ context: { queryInterface, logger } }) {
  logger.info(`${loggerPrefix} UPGRADE BEGIN: ${migrationName}`)

  if (await queryInterface.tableExists('podcasts')) {
    const tableDescription = await queryInterface.describeTable('podcasts')

    if (!tableDescription.filenameFormat) {
      logger.info(`${loggerPrefix} Adding filenameFormat column to podcasts table`)
      await queryInterface.addColumn('podcasts', 'filenameFormat', {
        type: queryInterface.sequelize.Sequelize.DataTypes.STRING,
        allowNull: false,
        defaultValue: ''
      })
    } else {
      logger.info(`${loggerPrefix} filenameFormat column already exists in podcasts table`)
    }
  } else {
    logger.info(`${loggerPrefix} podcasts table does not exist`)
  }

  logger.info(`${loggerPrefix} UPGRADE END: ${migrationName}`)
}

/**
 * This migration script removes the filenameFormat column from the podcasts table.
 *
 * @param {MigrationOptions} options - an object containing the migration context.
 * @returns {Promise<void>} - A promise that resolves when the migration is complete.
 */
async function down({ context: { queryInterface, logger } }) {
  logger.info(`${loggerPrefix} DOWNGRADE BEGIN: ${migrationName}`)

  if (await queryInterface.tableExists('podcasts')) {
    const tableDescription = await queryInterface.describeTable('podcasts')

    if (tableDescription.filenameFormat) {
      logger.info(`${loggerPrefix} Removing filenameFormat column from podcasts table`)
      await queryInterface.removeColumn('podcasts', 'filenameFormat')
    } else {
      logger.info(`${loggerPrefix} filenameFormat column does not exist in podcasts table`)
    }
  } else {
    logger.info(`${loggerPrefix} podcasts table does not exist`)
  }

  logger.info(`${loggerPrefix} DOWNGRADE END: ${migrationName}`)
}

module.exports = { up, down }
