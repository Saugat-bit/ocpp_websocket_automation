function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function randomFloat(min, max, decimals = 1) {
  return (Math.random() * (max - min) + min).toFixed(decimals);
}

module.exports = {
  randomInt,
  randomFloat
};
