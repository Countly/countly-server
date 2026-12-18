/**
 * /i/data-manager/event/change-category sets the category of the given events
 * in the app's events document.
 *
 * - events must be a JSON array of event key strings; anything else is a 400
 * - a key that cannot be used as a field name (__proto__, constructor,
 *   prototype) is a 400 and nothing is written, even with valid keys beside it
 * - an app without an events document gets a 404
 * - ingestion and category changes keep working after rejected requests
 *
 * Fixtures: two apps created here (one with ingested events, one without),
 * deleted afterwards.
 */

const should = require('should');
const supertest = require('supertest');
const testUtils = require('../../../test/testUtils');

const request = supertest(testUtils.url);

describe('Data manager event category change', function() {
    const STAMP = Date.now();
    const EVENT_A = 'dm_ev_a_' + STAMP;
    const EVENT_B = 'dm_ev_b_' + STAMP;
    const EVENT_C = 'dm_ev_c_' + STAMP;
    const CATEGORY_1 = 'dm_cat_1_' + STAMP;
    const CATEGORY_2 = 'dm_cat_2_' + STAMP;
    let API_KEY_ADMIN = '';
    let APP_ID = '';
    let APP_KEY = '';
    let EMPTY_APP_ID = '';

    /**
     * Create an app
     * @param {string} name - app name
     * @returns {Promise<object>} created app
     */
    async function createApp(name) {
        const res = await request.get('/i/apps/create').query({api_key: API_KEY_ADMIN, args: JSON.stringify({name: name})});
        res.status.should.equal(200, res.text);
        return res.body;
    }

    /**
     * Ingest events for the test app and wait until they are in its events document
     * @param {Array<string>} keys - event keys
     * @returns {Promise} resolves when all keys are listed
     */
    async function ingest(keys) {
        const res = await request.post('/i').type('form').send({
            app_key: APP_KEY,
            device_id: 'dm_device_' + STAMP,
            events: JSON.stringify(keys.map(key => ({key: key, count: 1})))
        });
        res.status.should.equal(200, res.text);
        await testUtils.eventually(async() => {
            const doc = await eventsDoc();
            should.exist(doc);
            keys.forEach(key => doc.list.should.containEql(key));
        }, {timeout: 30000, description: 'ingested events ' + keys.join(', ')});
    }

    /**
     * Read the test app's events document
     * @returns {Promise<object>} events document
     */
    function eventsDoc() {
        return testUtils.db.collection('events').findOne({_id: testUtils.db.ObjectID(APP_ID)});
    }

    /**
     * Call change-category
     * @param {*} events - value sent as the events parameter
     * @param {string} category - category
     * @param {string} [appId] - app id, defaults to the test app
     * @returns {Promise<object>} response
     */
    function changeCategory(events, category, appId) {
        return request.post('/i/data-manager/event/change-category').type('form').send({
            api_key: API_KEY_ADMIN,
            app_id: appId || APP_ID,
            category: category,
            events: events
        });
    }

    before(async function() {
        API_KEY_ADMIN = testUtils.get('API_KEY_ADMIN');
        const app = await createApp('dm_change_category_' + STAMP);
        APP_ID = app._id;
        APP_KEY = app.key;
        const empty = await createApp('dm_change_category_empty_' + STAMP);
        EMPTY_APP_ID = empty._id;
        await ingest([EVENT_A, EVENT_B]);
    });

    after(async function() {
        for (const appId of [APP_ID, EMPTY_APP_ID]) {
            if (appId) {
                await request.get('/i/apps/delete').query({api_key: API_KEY_ADMIN, args: JSON.stringify({app_id: appId})});
            }
        }
    });

    it('sets the category of two events', async function() {
        const res = await changeCategory(JSON.stringify([EVENT_A, EVENT_B]), CATEGORY_1);
        res.status.should.equal(200, res.text);

        const doc = await eventsDoc();
        doc.map[EVENT_A].should.have.property('category', CATEGORY_1);
        doc.map[EVENT_B].should.have.property('category', CATEGORY_1);
    });

    ['__proto__', 'constructor', 'prototype'].forEach(function(key) {
        it('rejects the event key ' + key + ' and writes nothing', async function() {
            const before = await eventsDoc();

            const res = await changeCategory(JSON.stringify([key]), CATEGORY_2);
            res.status.should.equal(400, res.text);

            const mixed = await changeCategory(JSON.stringify([EVENT_A, key]), CATEGORY_2);
            mixed.status.should.equal(400, mixed.text);

            const after = await eventsDoc();
            should(after).eql(before);
            Object.keys(after.map).should.not.containEql(key);
            after.map[EVENT_A].should.have.property('category', CATEGORY_1);
        });
    });

    it('rejects events that are not a JSON array of strings', async function() {
        const before = await eventsDoc();
        for (const events of ['not json', JSON.stringify({a: 1}), JSON.stringify([]), JSON.stringify([1]), JSON.stringify([EVENT_A, {key: EVENT_B}])]) {
            const res = await changeCategory(events, CATEGORY_2);
            res.status.should.equal(400, events + ' -> ' + res.text);
        }
        should(await eventsDoc()).eql(before);
    });

    it('returns 404 for an app without events', async function() {
        const res = await changeCategory(JSON.stringify([EVENT_A]), CATEGORY_2, EMPTY_APP_ID);
        res.status.should.equal(404, res.text);
        const doc = await testUtils.db.collection('events').findOne({_id: testUtils.db.ObjectID(EMPTY_APP_ID)});
        should.not.exist(doc);
    });

    it('still ingests events and changes categories after rejected requests', async function() {
        await ingest([EVENT_C]);

        const res = await changeCategory(JSON.stringify([EVENT_B, EVENT_C]), CATEGORY_2);
        res.status.should.equal(200, res.text);

        const doc = await eventsDoc();
        doc.map[EVENT_A].should.have.property('category', CATEGORY_1);
        doc.map[EVENT_B].should.have.property('category', CATEGORY_2);
        doc.map[EVENT_C].should.have.property('category', CATEGORY_2);
        Object.keys(doc.map).should.not.containEql('prototype');
    });
});
