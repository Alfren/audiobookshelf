const { expect } = require('chai')
const sinon = require('sinon')

const Logger = require('../../../server/Logger')
const podcastUtils = require('../../../server/utils/podcastUtils')

// Stub getPodcastFeed BEFORE requiring PodcastManager so the destructured
// binding inside PodcastManager captures the stub (Node module cache).
const getPodcastFeedStub = sinon.stub(podcastUtils, 'getPodcastFeed')

const PodcastManager = require('../../../server/managers/PodcastManager')
const { parseAutoDownloadExclusions, episodeMatchesExclusions } = podcastUtils

const makePodcastLibraryItem = (autoDownloadExclude, hasEpisode = () => false) => ({
  id: 'lib-item-1',
  media: {
    id: 'podcast-1',
    title: 'Test Podcast',
    feedURL: 'https://example.com/feed.xml',
    autoDownloadExclude,
    checkHasEpisodeByFeedEpisode: hasEpisode
  }
})

const makeEpisode = (title, publishedAt) => ({
  title,
  publishedAt,
  enclosure: { url: `https://example.com/${publishedAt}.mp3` }
})

describe('Podcast auto-download exclusions', () => {
  before(() => {
    if (global.PodcastDownloadTimeout === undefined) {
      global.PodcastDownloadTimeout = 30000
    }
  })

  describe('parseAutoDownloadExclusions', () => {
    it('returns no keywords for empty, whitespace-only or non-string fields', () => {
      expect(parseAutoDownloadExclusions('')).to.deep.equal([])
      expect(parseAutoDownloadExclusions('  \n \n\t\n')).to.deep.equal([])
      expect(parseAutoDownloadExclusions(undefined)).to.deep.equal([])
      expect(parseAutoDownloadExclusions(null)).to.deep.equal([])
      expect(parseAutoDownloadExclusions(123)).to.deep.equal([])
    })

    it('trims lines and ignores empty lines', () => {
      expect(parseAutoDownloadExclusions(' teaser \n\n  bonus  \n')).to.deep.equal(['teaser', 'bonus'])
    })
  })

  describe('episodeMatchesExclusions', () => {
    it('matches case-insensitively as a substring', () => {
      expect(episodeMatchesExclusions('Episode [TEASER] part 1', '[teaser]')).to.be.true
      expect(episodeMatchesExclusions('Episode [teaser] part 1', '[TEASER]')).to.be.true
    })

    it('does not match when the keyword is absent', () => {
      expect(episodeMatchesExclusions('Regular Episode 5', '[teaser]')).to.be.false
    })

    it('matches when any of multiple keywords match', () => {
      expect(episodeMatchesExclusions('Weekly roundup', 'teaser\nroundup')).to.be.true
      expect(episodeMatchesExclusions('Something else', 'teaser\nroundup')).to.be.false
    })

    it('matches nothing when the exclusion field is empty', () => {
      expect(episodeMatchesExclusions('Episode [TEASER]', '')).to.be.false
      expect(episodeMatchesExclusions('Episode [TEASER]', undefined)).to.be.false
    })

    it('treats keywords as newline-separated so they may contain commas', () => {
      expect(episodeMatchesExclusions('Sponsors: Acme, Corp show', 'acme, corp')).to.be.true
      // A single keyword containing a comma only matches the full substring
      expect(episodeMatchesExclusions('Acme', 'acme, corp')).to.be.false
    })

    it('handles a missing episode title', () => {
      expect(episodeMatchesExclusions(null, 'teaser')).to.be.false
      expect(episodeMatchesExclusions(undefined, 'teaser')).to.be.false
    })
  })

  describe('checkPodcastForNewEpisodes', () => {
    let podcastManager

    beforeEach(() => {
      sinon.stub(Logger, 'debug')
      sinon.stub(Logger, 'info')
      sinon.stub(Logger, 'warn')
      sinon.stub(Logger, 'error')
      getPodcastFeedStub.reset()
      podcastManager = new PodcastManager()
    })

    afterEach(() => {
      // Restore only the Logger stubs: getPodcastFeedStub must stay in place
      // because PodcastManager captured the stubbed binding at require time.
      Logger.debug.restore()
      Logger.info.restore()
      Logger.warn.restore()
      Logger.error.restore()
    })

    it('excludes episodes matching the exclusion keywords', async () => {
      getPodcastFeedStub.resolves({
        episodes: [makeEpisode('Episode 3', 300), makeEpisode('Episode 2 [TEASER]', 200), makeEpisode('Episode 1', 100)]
      })
      const libraryItem = makePodcastLibraryItem('[teaser]')

      const newEpisodes = await podcastManager.checkPodcastForNewEpisodes(libraryItem, 0, 3)

      expect(newEpisodes?.map((ep) => ep.title)).to.deep.equal(['Episode 3', 'Episode 1'])
    })

    it('does not let excluded episodes consume the maxNewEpisodes quota', async () => {
      getPodcastFeedStub.resolves({
        episodes: [makeEpisode('Episode 3 [TEASER]', 300), makeEpisode('Episode 2', 200), makeEpisode('Episode 1', 100)]
      })
      const libraryItem = makePodcastLibraryItem('[TEASER]')

      // Only 2 downloads allowed: the teaser must not take one of the slots
      const newEpisodes = await podcastManager.checkPodcastForNewEpisodes(libraryItem, 0, 2)

      expect(newEpisodes?.map((ep) => ep.title)).to.deep.equal(['Episode 2', 'Episode 1'])
    })

    it('keeps current behavior when the exclusion field is empty', async () => {
      getPodcastFeedStub.resolves({
        episodes: [makeEpisode('Episode 3', 300), makeEpisode('Episode 2 [TEASER]', 200), makeEpisode('Episode 1', 100)]
      })
      const libraryItem = makePodcastLibraryItem('')

      const newEpisodes = await podcastManager.checkPodcastForNewEpisodes(libraryItem, 0, 3)

      expect(newEpisodes?.map((ep) => ep.title)).to.deep.equal(['Episode 3', 'Episode 2 [TEASER]', 'Episode 1'])
    })

    it('still filters out already-downloaded episodes', async () => {
      getPodcastFeedStub.resolves({
        episodes: [makeEpisode('Episode 3', 300), makeEpisode('Episode 2', 200), makeEpisode('Episode 1', 100)]
      })
      const libraryItem = makePodcastLibraryItem('teaser', (ep) => ep.title === 'Episode 2')

      const newEpisodes = await podcastManager.checkPodcastForNewEpisodes(libraryItem, 0, 3)

      expect(newEpisodes?.map((ep) => ep.title)).to.deep.equal(['Episode 3', 'Episode 1'])
    })

    it('still filters out episodes published before the check date', async () => {
      getPodcastFeedStub.resolves({
        episodes: [makeEpisode('Episode 3', 300), makeEpisode('Episode 2 [TEASER]', 200), makeEpisode('Episode 1', 100)]
      })
      const libraryItem = makePodcastLibraryItem('[teaser]')

      const newEpisodes = await podcastManager.checkPodcastForNewEpisodes(libraryItem, 150, 3)

      expect(newEpisodes?.map((ep) => ep.title)).to.deep.equal(['Episode 3'])
    })
  })
})
