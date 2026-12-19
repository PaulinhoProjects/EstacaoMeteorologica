// Liga ou desliga o envio ao Weather Underground. Rode no PC servidor, na pasta do projeto:
//   node backend\configurar-wunderground.js             pede o Station ID e a Station Key
//   node backend\configurar-wunderground.js --desligar  apaga os dois e para de enviar
'use strict';
require('./configurar-weathercloud').cadastrar({ campo: 'wunderground', titulo: 'Weather Underground', rotuloId: 'Station ID', rotuloChave: 'Station Key',
  valida: require('./wunderground').credenciaisValidas });
