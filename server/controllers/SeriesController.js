const { Request, Response, NextFunction } = require('express')
const Logger = require('../Logger')
const SocketAuthority = require('../SocketAuthority')
const Database = require('../Database')

const RssFeedManager = require('../managers/RssFeedManager')

const libraryItemsBookFilters = require('../utils/queries/libraryItemsBookFilters')
const htmlSanitizer = require('../utils/htmlSanitizer')
const { getTitleIgnorePrefix } = require('../utils/index')

/**
 * @param {string} description
 * @returns {string|null}
 */
function sanitizeSeriesDescription(description) {
  const sanitizedDescription = htmlSanitizer.sanitize(description)
  if (sanitizedDescription !== description) {
    Logger.debug(`[SeriesController] Sanitized description from "${description}" to "${sanitizedDescription}"`)
  }
  return sanitizedDescription || null
}

/**
 * @typedef RequestUserObject
 * @property {import('../models/User')} user
 *
 * @typedef {Request & RequestUserObject} RequestWithUser
 *
 * @typedef RequestEntityObject
 * @property {import('../models/Series')} series
 *
 * @typedef {RequestWithUser & RequestEntityObject} SeriesControllerRequest
 */

class SeriesController {
  constructor() {}

  /**
   * @deprecated
   * /api/series/:id
   *
   * TODO: Update mobile app to use /api/libraries/:id/series/:seriesId API route instead
   * Series are not library specific so we need to know what the library id is
   *
   * @param {SeriesControllerRequest} req
   * @param {Response} res
   */
  async findOne(req, res) {
    const include = (req.query.include || '')
      .split(',')
      .map((v) => v.trim())
      .filter((v) => !!v)

    const seriesJson = req.series.toOldJSON()

    // Add progress map with isFinished flag
    if (include.includes('progress')) {
      const libraryItemsInSeries = req.libraryItemsInSeries
      const libraryItemsFinished = libraryItemsInSeries.filter((li) => {
        return req.user.getMediaProgress(li.media.id)?.isFinished
      })
      seriesJson.progress = {
        libraryItemIds: libraryItemsInSeries.map((li) => li.id),
        libraryItemIdsFinished: libraryItemsFinished.map((li) => li.id),
        isFinished: libraryItemsFinished.length === libraryItemsInSeries.length
      }
    }

    if (include.includes('rssfeed')) {
      const feedObj = await RssFeedManager.findFeedForEntityId(seriesJson.id)
      seriesJson.rssFeed = feedObj?.toOldJSONMinified() || null
    }

    res.json(seriesJson)
  }

  /**
   * PATCH: /api/series/:id
   * Update series name and/or description.
   * Renaming to a name already used by another series in the same library
   * (case-insensitive) is rejected. The description is sanitized.
   *
   * @param {SeriesControllerRequest} req
   * @param {Response} res
   */
  async update(req, res) {
    const keysToUpdate = ['name', 'description']
    const payload = {}
    for (const key of keysToUpdate) {
      if (req.body[key] !== undefined && typeof req.body[key] === 'string') {
        payload[key] = req.body[key]
      }
    }
    if (!Object.keys(payload).length) {
      return res.status(400).send('No valid fields to update')
    }

    if (payload.description) {
      payload.description = sanitizeSeriesDescription(payload.description)
    }

    if (payload.name !== undefined && payload.name !== req.series.name) {
      // Reject renames that collide with another series in the same library (case-insensitive)
      const existingSeries = await Database.seriesModel.getByNameAndLibrary(payload.name, req.series.libraryId)
      if (existingSeries && existingSeries.id !== req.series.id) {
        Logger.warn(`[SeriesController] Rejected rename of series "${req.series.id}" to "${payload.name}": name already used in library "${req.series.libraryId}"`)
        return res.status(409).send('A series with that name already exists in this library')
      }
      // Keep the sort prefix in sync with the new name, same as series creation
      payload.nameIgnorePrefix = getTitleIgnorePrefix(payload.name)
    }

    req.series.set(payload)
    if (req.series.changed()) {
      try {
        await req.series.save()
      } catch (error) {
        if (error.name !== 'SequelizeUniqueConstraintError') throw error
        // Race safety: a series with this name was created between the check above and this save
        Logger.warn(`[SeriesController] Rename of series "${req.series.id}" hit the unique name constraint in library "${req.series.libraryId}"`)
        return res.status(409).send('A series with that name already exists in this library')
      }
      SocketAuthority.libraryEmitter('series_updated', req.series.toOldJSON(), req.series.libraryId)
    }
    res.json(req.series.toOldJSON())
  }

  /**
   *
   * @param {RequestWithUser} req
   * @param {Response} res
   * @param {NextFunction} next
   */
  async middleware(req, res, next) {
    const series = await Database.seriesModel.findByPk(req.params.id)
    if (!series) return res.sendStatus(404)
    if (!req.user.checkCanAccessLibrary(series.libraryId)) {
      Logger.warn(`[SeriesController] User "${req.user.username}" attempted to access series "${series.id}" without access to the library`)
      return res.sendStatus(404)
    }

    /**
     * Filter out any library items not accessible to user
     */
    const libraryItems = await libraryItemsBookFilters.getLibraryItemsForSeries(series, req.user)
    if (!libraryItems.length) {
      Logger.warn(`[SeriesController] User "${req.user.username}" attempted to access series "${series.id}" with no accessible books`)
      return res.sendStatus(404)
    }

    if (req.method == 'DELETE' && !req.user.canDelete) {
      Logger.warn(`[SeriesController] User "${req.user.username}" attempted to delete without permission`)
      return res.sendStatus(403)
    } else if ((req.method == 'PATCH' || req.method == 'POST') && !req.user.canUpdate) {
      Logger.warn(`[SeriesController] User "${req.user.username}" attempted to update without permission`)
      return res.sendStatus(403)
    }

    req.series = series
    req.libraryItemsInSeries = libraryItems
    next()
  }
}
module.exports = new SeriesController()
