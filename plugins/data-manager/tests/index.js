require('./categories.js');
require('./change-category.js');

try {
    require('./index.ee.js');
}
catch (e) {
    console.log("running only CE edition tests");
}
