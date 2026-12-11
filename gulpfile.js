// import { createRequire } from 'module';
// const require = createRequire(import.meta.url);

//用到的各个插件
var gulp = require('gulp');
var cleanCSS = require('gulp-clean-css');
var htmlmin = require('gulp-html-minifier-terser');
var htmlclean = require('gulp-htmlclean');
var postcss = require('postcss');
var cssnano = require('cssnano');
var { Transform } = require('stream');
// gulp-tester
var terser = require('gulp-terser');
// 压缩js
gulp.task('compress', () => {
  // 必须 return 这条 stream：不 return 的话 gulp 会认为任务已结束，
  // 可能在 terser 还没写完 public 时就退出，导致 JS 压缩结果时有时无。
  // [2026-10-03 重构] 原写法漏了 return，且声明了 async 却没有 await。
  return gulp.src(['./public/**/*.js', '!./public/**/*.min.js'])
    .pipe(terser())
    .pipe(gulp.dest('./public'));
});
gulp.task('minify-css', () => {
  // 【2026-10-04 / 2026-12-07】clean-css 4.x（ie11 兼容模式）不认识 @container，
  // 因此 site-inject.css 与 twikoo.css 交由下方支持现代 CSS 的 minify-modern-css（postcss + cssnano）压缩；
  // fonts/**/*.css 与 fa6-all.min.css 本身已压缩，直接跳过避免二次改写。
  return gulp.src([
    './public/**/*.css',
    '!./public/css/site-inject.css',
    '!./public/css/twikoo.css',
    '!./public/css/fa6-all.min.css',
    '!./public/fonts/**/*.css'
  ])
    .pipe(cleanCSS({
      compatibility: 'ie11'
    }))
    .pipe(gulp.dest('./public'));
});
gulp.task('minify-modern-css', () => {
  var processor = postcss([cssnano({ preset: ['default', { calc: false }] })]);
  var transform = new Transform({
    objectMode: true,
    transform(file, enc, cb) {
      if (file.isNull() || !file.isBuffer()) return cb(null, file);
      processor.process(file.contents.toString('utf8'), { from: file.path, to: file.path })
        .then((res) => {
          file.contents = Buffer.from(res.css, 'utf8');
          cb(null, file);
        })
        .catch(cb);
    }
  });
  return gulp.src([
    './public/css/site-inject.css',
    './public/css/twikoo.css'
  ], { base: './public', allowEmpty: true })
    .pipe(transform)
    .pipe(gulp.dest('./public'));
});
//压缩html
gulp.task('minify-html', () => {
  return gulp.src('./public/**/*.html')
    .pipe(htmlclean())
    .pipe(htmlmin({
      removeComments: true, //清除html注释
      collapseWhitespace: true, //压缩html
      collapseBooleanAttributes: true,
      //省略布尔属性的值，例如：<input checked="true"/> ==> <input />
      removeEmptyAttributes: true,
      //删除所有空格作属性值，例如：<input id="" /> ==> <input />
      removeScriptTypeAttributes: true,
      //删除<script>的type="text/javascript"
      removeStyleLinkTypeAttributes: true,
      //删除<style>和<link>的 type="text/css"
      minifyJS: true, //压缩页面 JS
      minifyCSS: true, //压缩页面 CSS
      minifyURLs: true  //压缩页面URL
    }))
    .pipe(gulp.dest('./public'))
});

// 运行gulp命令时依次执行以下任务
gulp.task('default', gulp.parallel(
  'compress', 'minify-css', 'minify-modern-css', 'minify-html'
))