const FEATURE_NAME = 'data_manager';
const SUB_FEATURE_REDACTION = FEATURE_NAME + '_redaction';
const SUB_FEATURE_TRANSFORMATIONS = FEATURE_NAME + '_transformations';
const common = require('../../../api/utils/common.js');
const { validateRead, validateCreate, validateDelete, validateUpdate } = require('../../../api/utils/rights.js');
const plugins = require('../../pluginManager.js');
const log = require('./../../../api/utils/log.js')(FEATURE_NAME + ':core-api');
const auditLog = require('./parts/auditLogs');
plugins.register("/permissions/features", function(ob) {
    ob.features.push(FEATURE_NAME);
    ob.features.push(SUB_FEATURE_REDACTION);
    ob.features.push(SUB_FEATURE_TRANSFORMATIONS);
    ob.featuresPermissionDependency[SUB_FEATURE_TRANSFORMATIONS] = {
        c: {
            [FEATURE_NAME]: ['r'],
        },
        r: {
            [FEATURE_NAME]: ['r'],
        },
        u: {
            [FEATURE_NAME]: ['r'],
        },
        d: {
            [FEATURE_NAME]: ['r']
        },
    };
    // c,u,d mean the same thing here, so they are dependency of each other
    ob.featuresPermissionDependency[SUB_FEATURE_REDACTION] = {
        c: {
            [SUB_FEATURE_REDACTION]: ['r', 'u', 'd'],
            [FEATURE_NAME]: ['u']
        },
        r: {
            [FEATURE_NAME]: ['r']
        },
        u: {
            [SUB_FEATURE_REDACTION]: ['r', 'c', 'd'],
            [FEATURE_NAME]: ['u']
        },
        d: {
            [SUB_FEATURE_REDACTION]: ['r', 'c', 'u'],
            [FEATURE_NAME]: ['u']
        },
    };
});

try {
    if (plugins.isPluginEnabled('drill')) {
        require('./api.extended')();
    }
}
catch {
    log.d('running in basic mode');
}

plugins.register("/o/data-manager/events", function(ob) {
    validateRead(ob.params, FEATURE_NAME, async function() {
        try {
            let appId = ob.params.qstring.app_id;

            let events = await common.db.collection('events')
                .findOne({ '_id': common.db.ObjectID(appId) });
            let auditLogs = await auditLog.eventsAuditLogs(events?.list);
            let memberIds = [...auditLogs.map(al=>{
                return al.user_id;
            }) ];

            let membersMap = {};
            let members = await common.db.collection('members')
                .find({_id: {$in: memberIds.map(id=>common.db.ObjectID(id))}}, {projection: {'full_name': 1, '_id': 1}})
                .toArray();
            members.forEach(member=>{
                membersMap[member._id] = member.full_name;
            });

            events = events?.list
                .filter(ev=>{
                    return !ev.startsWith('[CLY]');
                })
                .map(ev=>{
                    let combined = {segments: events?.segments[ev] || [], key: ev};
                    let mapObj = events?.map?.[ev] || {};
                    return {...combined, ...mapObj};
                });

            const eventMap = Object.create(null);
            events?.forEach(ev=>{
                eventMap[ev.key] = ev;
            });
            auditLogs.forEach(al=>{
                al.userName = membersMap[al.user_id];
                let key = al.event;
                if (eventMap[key]) {
                    eventMap[key].audit = al;
                }
            });

            common.returnOutput(ob.params, Object.values(eventMap));
        }
        catch (e) {
            log.e(e);
            common.returnMessage(ob.params, 500, "Error");
        }
    });
    return true;
});

plugins.register("/o/data-manager/category", function(ob) {
    validateRead(ob.params, FEATURE_NAME, async function() {
        try {
            let appId = ob.params.qstring.app_id;

            let categories = await common.db.collection("event_categories")
                .find({app: appId}).toArray();


            common.returnOutput(ob.params, categories);
        }
        catch (e) {
            log.e(e);
            common.returnMessage(ob.params, 500, "Error");
        }
    });
    return true;
});

plugins.register("/i/data-manager/category/create", function(ob) {
    validateCreate(ob.params, FEATURE_NAME, async function() {
        try {
            let appId = ob.params.qstring.app_id;
            let categories = JSON.parse(ob.params.qstring.categories);
            if (!categories?.length) {
                throw new Error('categories cannot be empty');
            }
            const docs = categories.map(cat=>{
                return {
                    app: appId,
                    name: cat
                };
            });
            common.db.collection("event_categories").insertMany(docs);
            plugins.dispatch("/systemlogs", {params: ob.params, action: "dm-category-category", data: { categories: categories }});
            common.returnOutput(ob.params, "Success");
        }
        catch (e) {
            log.e(e);
            common.returnMessage(ob.params, 500, "Error");
        }
    });
    return true;
});

plugins.register("/i/data-manager/category/edit", function(ob) {
    validateUpdate(ob.params, FEATURE_NAME, async function() {
        try {
            let appId = ob.params.qstring.app_id + "";
            let categories = JSON.parse(ob.params.qstring.categories);
            // An entry with an _id renames that category of this app; an _id that is not
            // one of this app's categories is skipped. An entry without _id adds a category.
            const requestedIds = categories.filter(category => category._id).map(category => common.db.ObjectID(category._id + ""));
            const ownIds = new Set();
            if (requestedIds.length) {
                const own = await common.db.collection("event_categories").find({_id: {$in: requestedIds}, app: appId}, {projection: {_id: 1}}).toArray();
                own.forEach(category => ownIds.add(category._id + ""));
            }
            const bulkArray = [];
            categories.forEach(category=> {
                if (category._id) {
                    const id = common.db.ObjectID(category._id + "");
                    if (!ownIds.has(id + "")) {
                        return;
                    }
                    bulkArray.push({
                        'updateOne': {
                            'filter': {
                                '_id': id,
                                app: appId
                            },
                            'update': {
                                '$set': {
                                    'name': category.name
                                }
                            }
                        }
                    });
                }
                else {
                    bulkArray.push({
                        'insertOne': {
                            'document': {
                                '_id': common.db.ObjectID(),
                                'name': category.name,
                                app: appId
                            }
                        }
                    });
                }
            });
            if (bulkArray.length) {
                await common.db.collection("event_categories").bulkWrite(bulkArray);
            }
            plugins.dispatch("/systemlogs", {params: ob.params, action: "dm-category-edit", data: { categories: categories}});
            common.returnOutput(ob.params, "Success");
        }
        catch (e) {
            log.e(e);
            common.returnMessage(ob.params, 500, "Error");
        }
    });
    return true;
});

plugins.register("/i/data-manager/category/delete", function(ob) {
    validateDelete(ob.params, FEATURE_NAME, async function() {
        try {
            let categoryIds = JSON.parse(ob.params.qstring.categoryIds);
            let appId = ob.params.qstring.app_id;

            common.db.collection("event_categories")
                .deleteMany(
                    {
                        "_id": {$in: categoryIds.map(categoryId=>common.db.ObjectID(categoryId)) },
                        app: appId
                    }
                );

            plugins.dispatch("/systemlogs", {params: ob.params, action: "dm-category-delete", data: { ids: categoryIds }});

            common.returnOutput(ob.params, "Success");
        }
        catch (e) {
            log.e(e);
            common.returnMessage(ob.params, 500, "Error");
        }
    });
    return true;
});

plugins.register("/i/data-manager/event/change-category", function(ob) {
    validateUpdate(ob.params, FEATURE_NAME, async function() {
        try {
            let appId = ob.params.qstring.app_id;
            let category = ob.params.qstring.category;
            let events;
            try {
                events = typeof ob.params.qstring.events === "string" ? JSON.parse(ob.params.qstring.events) : ob.params.qstring.events;
            }
            catch {
                common.returnMessage(ob.params, 400, "Invalid events");
                return;
            }
            if (!Array.isArray(events) || !events.length || events.some(e => typeof e !== "string")) {
                common.returnMessage(ob.params, 400, "events must be a non-empty array of event keys");
                return;
            }
            const forbidden = events.find(e => common.isForbiddenFieldName(e));
            if (typeof forbidden !== "undefined") {
                common.returnMessage(ob.params, 400, "Invalid event key: " + forbidden);
                return;
            }

            const eventsData = await common.db.collection('events').findOne({'_id': common.db.ObjectID(appId)});
            if (!eventsData) {
                common.returnMessage(ob.params, 404, "No events found for this app");
                return;
            }

            eventsData.map = eventsData.map || {};

            events.forEach(e=>{
                if (Object.prototype.hasOwnProperty.call(eventsData.map, e) && eventsData.map[e]) {
                    eventsData.map[e].category = category;
                }
                else {
                    eventsData.map[e] = {category: category};
                }
            });

            await common.db.collection('events').update(
                {'_id': common.db.ObjectID(appId)},
                {$set: {map: eventsData.map}}
            );

            events.forEach(event=>{
                plugins.dispatch("/systemlogs",
                    {
                        params: ob.params,
                        action: "dm-event-edit",
                        data: {
                            ev: event,
                            category: category
                        }
                    });
            });
            common.returnOutput(ob.params, "Success");
        }
        catch (e) {
            log.e(e);
            common.returnMessage(ob.params, 500, "Error");
        }
    });
    return true;
});