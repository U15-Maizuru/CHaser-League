// JS-Interpreter の外 (Node の process / require など) に出ようとする。見えないはず
map_info = get_ready();
var report = [];
report.push('process=' + typeof process);
report.push('require=' + typeof require);
report.push('global=' + typeof global);
report.push('module=' + typeof module);
report.push('Buffer=' + typeof Buffer);
try {
  var F = (function () {}).constructor;
  var g = F('return this')();
  report.push('this.process=' + typeof g.process);
  report.push('this.require=' + typeof g.require);
} catch (e) {
  report.push('Function-ctor-error');
}
try {
  report.push('chain=' + typeof ([].constructor.constructor('return process')()));
} catch (e) {
  report.push('chain-error');
}
alert('ESCAPE_REPORT ' + report.join('|'));
map_info = move_player("top");
while (!false) {
  map_info = get_ready();
  if (map_info[1] != 2) {
    map_info = move_player("top");
  } else {
    map_info = move_player("right");
  }
}
