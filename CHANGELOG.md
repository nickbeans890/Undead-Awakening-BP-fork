# Changelog

Todas las versiones relevantes de Undead Awakening.

## [4.6.0] - 2026-12-12

### Ahogados en tierra

- **Barquero** (rios y lagos): sigue por el agua a quien va por la orilla, pega un remazo que empuja hacia el agua y vuelca los botes normales. El escudo lo aturde; dos golpes hacen que suelte el bote.
- **Naufrago** (playas, tambien de dia): un cuerpo junto a una caja con botin. Se levanta al acercarse, al darle la espalda o al abrir la caja. Tumbado recibe el doble. Tres de cada diez no se levantan nunca.
- **Redero** (rios, costa y playas): lanza una red que no deja correr ni saltar. Se corta con 5 golpes, o con 3 de un amigo.
- **Noche de marea**: algunas noches de lluvia salen en grupo del agua cercana. Mojados van rapidos; en seco, lentos.
- El abordador y el pescador salen mas en los rios.
- Pruebas: `/scriptevent udaw:wreck [still]` y `/scriptevent udaw:tide`. Codigo en `scripts/entities/ferryman.js`, `castaway.js`, `netter.js` y `scripts/tide.js`.

### El canon se carga a mano
- Sin enfriamiento: despues de disparar hay que limpiarlo, meter la polvora, empujarla, meter la municion y empujar otra vez (unos 13 s). Clic con la municion en la mano, montado o a pie.
- El jugador se coloca junto a la boca, se ve en tercera persona y al acabar recupera la camara; si iba montado, vuelve a su sitio. Uno nuevo viene limpio y se salta el primer paso.
- **Puntos de guardado**: agacharse, saltar o recibir un golpe lo para, y se sigue desde el ultimo paso hecho, aunque sea otro jugador. El canon lo recuerda al recargar el mundo, igual que la municion. La municion se gasta al entrar en la boca; con ella dentro, el pedernal sirve para terminar.
- Quien va montado empuja el canon de pie en vez de ir sentado. El asiento esta un poco mas atras.
- Corregido: al cargar, el jugador quedaba un bloque enterrado.
- Cada carga gasta 1 de polvora, al meterla. Al recoger el canon se devuelve.
- **Bala rasa**: dana a 3 bloques del impacto, abolla el sitio y rebota hasta 3 veces si llega rasante. Suelo blando: hoyo y tierra hundida. Suelo duro: media losa y grietas. Muros: el primer impacto agrieta y el segundo rompe. Atraviesa madera, cristal y hojas. La arena, la grava y el barro se la tragan. Con `mobGriefing` apagada no toca los bloques, pero hiere y rebota igual.
- Antes el efecto esperaba a que el juego diera la bala por posada (`isOnGround`), cosa que una bala clavada no parece hacer; ahora usa el aviso de choque (`projectileHitBlock`).
- La metralla y el aceite llevan `variant` 1, para verse mas pequenas que la bala.
- Codigo en `scripts/entities/cannon_reload.js` y `scripts/entities/cannonball.js`.

### Fortaleza y diario
- Los guardias a pie que persiguen a alguien sin verlo y llevan 4 s sin avanzar saltan hacia el, por si los frena un mueble.
- Pagina del Mariscal en el bestiario.

### Asedios y mobGriefing
- Con `mobGriefing` apagada, el minero y el lenador no rompen bloques y el constructor no pone tierra: pelean como un zombi normal. Al encenderla vuelven a asediar en un par de segundos.

### Rendimiento, equilibrio y limpieza
- **Rendimiento**: los soldados de aldea piden cada posicion una sola vez por tick; los zombis TNT, saqueador, evocador y abordador se apuntan al aparecer (`scripts/globalVar/tracker.js`) en vez de buscarse por las tres dimensiones; el barco hostil mira el bioma antes que la columna de bloques; el foco de la horda solo revisa a los del jugador elegido. Los zombis buscan objetivo cada segundo.
- **Curas**: manzana de oro 25 (antes 15), encantada 60 (antes 15), zanahoria de oro 15 (antes 20).
- **Experiencia**: guerrero, vindicador, soldado caido y lastre 5; coracero, viral y evocador 10; golem y ravager 20.
- **Botin propio** para incendiario, soldado caido, pala, guerrero, saqueador, vindicador, evocador, pescador y abordador.
- **Velocidad**: guerrero 0,27 (antes 0,3) y saqueador 0,35 (antes 0,4).
- **Arreglos**: el evocador vuelve a atacar despues de recargar el mundo; el saqueador zombi ya no placa a jugadores en creativo; quien sale de la partida derribado puede moverse al volver; la pechera pesada frena tambien el tiro que mataria.
- **Limpieza**: fuera las trazas de diagnostico, el titulo de prueba de la infeccion y el codigo sin uso.

### Los virales
- Quien muere con **mas del 40 %** de infeccion se levanta a los 3 segundos (`udaw:zombie_viral`, `scripts/entities/viral.js`). Los objetos caen como siempre; el viral lleva una copia de la armadura y de lo que tenia en la mano, y nunca la suelta. En pacifico no aparece.
- Va primero a por el jugador del que salio. Uno por jugador, y se marcha a los 10 minutos. Si no tiene a nadie cerca, se aparta antes de las cosas del muerto.
- **Corredor** (24 de vida): a cuatro patas. Se agazapa, salta, tira al suelo y arana. Se suelta agachandose varias veces o si le pega un amigo; si falla el salto queda aturdido. Un peto pesado o el escudo lo frenan.
- **Coracero** (45): con alguna pieza pesada. Se cubre, retrocede y embiste. Un disparo lo aturde, y chocar contra un muro tambien.
- **Duelista** (30): con un arma cuerpo a cuerpo y sin armadura pesada. Estocada, finta y parada con respuesta; golpearlo en el destello lo deja abierto. Con un arma de fuego en la mano sale un corredor que la lleva a la espalda: no dispara.
- Pruebas: `/scriptevent udaw:infection 60` pone la infeccion, `/scriptevent udaw:viral [0|1|2]` saca el tuyo con lo que lleves puesto.

### Se va el Farolero
- Quitado `udaw:zombie_lantern`: entidad, huevo, botin, cadaver, animaciones, pagina del diario y su aparicion con niebla. Los que hubiera en un mundo desaparecen al cargarlo; los diarios empezados siguen funcionando.
- Los demas ahogados siguen igual, con sus propias reglas de aparicion.

### Tres idiomas nuevos
- Frances (`fr_FR`), aleman (`de_DE`) y ruso (`ru_RU`): objetos, criaturas, asedio, barcos, caracol, Mariscal y diario completo. Con los cinco de antes son ocho.

### Despues del vortice: dos sucesos nuevos
Solo pasan con el vortice cerrado. En pacifico, ninguno.
- **La reconquista** (`scripts/entities/caravan.js`): suena un cuerno y una caravana (carro, mula, carretero y cinco soldados) pide escolta hasta una aldea. Cada 4 a 6 dias, de dia, si hay una aldea conocida cerca (se apunta sola al pasar por ella).
  - El carro solo avanza con un jugador a menos de 26 bloques. Rodea muros, evita el agua si puede y vadea si no hay otro paso.
  - Hasta tres emboscadas por el camino, mayores cuantos mas jugadores haya. Al acabar, los soldados vuelven a su sitio.
  - Al llegar: suministros segun como venga el carro, mejores precios dos dias, hasta seis soldados de guardia y la aldea queda **protegida** (no nacen zombis en ella; los asedios si la atacan). El carro vende durante un dia.
  - Si se rompe el carro se pierde la mision y casi toda la carga.
  - Los jugadores y las balas de los soldados no dañan el carro.
- **La noche en silencio** (`scripts/silence.js`): una noche sin zombis, con niebla y una campana lejos. A la siguiente, al anochecer, vuelven todos juntos y del mismo lado. Al menos 8 dias entre una y otra. Los que tienen nombre y los de un asedio no desaparecen.
- Pruebas: `/scriptevent udaw:caravan` (cerca de una aldea), `/scriptevent udaw:silence` (otra vez para quitarla) y `/scriptevent udaw:silence return`.
- Dos paginas nuevas en el diario. Spacemarine32 sale tambien como constructor en los creditos.
- Corregido: el Cuerno de guerra pedia un sonido que no existe en Bedrock; ahora usa `horn.call.0`.

### Musica del Mariscal y creditos en el diario
- La pelea contra El Mariscal tiene su propio tema: White Limestone, de BOBJT. El titulo sale en la barra cuando empieza y nadie esta hablando.
- Sexta pestaña del diario, **Creditos**: una pagina por persona con su retrato y lo que hace. Siempre esta a la vista y no cuenta como paginas por descubrir.

### Fortaleza: por dentro y con luz (`tools/build-fortress.py`)
- El castillo ahora tiene habitaciones: armeria, cuerpo de guardia, despensa, cocina, cinco dormitorios, el cuarto del oficial, sala comun, biblioteca, cuarto del comandante, taller, polvorin y laboratorio. En los patios, huerto, pozo, lena, herreria, carros y unas tumbas abiertas.
- Todo sitio donde cabe un zombi tiene luz de 9 o mas (los zombis aparecen con 8 o menos), tambien en los adarves, los tejados y hasta la linea de estacas. El generador lo calcula y rellena con bloques de luz lo que no alcanzan las lamparas.
- 12 guardias mas repartidos por las habitaciones y los patios; tambien son sitios de donde pueden salir refuerzos.
- `/scriptevent udaw:fortress rebuild` la vuelve a construir donde esta, sin perder el progreso (guardias vencidos, vortice cerrado). Lo que se haya guardado dentro si se pierde.
- Para los zombis que asedian, los bloques de luz ya no cuentan como un muro.

### Nuevo enemigo: Ravager zombi (`udaw:zombie_ravager`, `scripts/entities/zombie_ravager.js`)
- Aparece cuando un no muerto mata a un ravager: el mismo cuerpo se vuelve a levantar. No cuentan la lava, las caidas ni los jugadores. Si tenia nombre, lo conserva.
- 110 de vida, 11 de daño. Mordisco (del motor), embestida, cornada que lanza al aire, pisoton cuya onda avanza hacia delante (se salta), coz a quien tenga detras y rugido, que aparta y acelera 6 s a los zombis cercanos.
- La embestida avisa: escarba dos veces. Si choca de frente con un muro queda aturdido 4 s y recibe un 50 % mas de daño. Al recuperarse ruge si alguien se ha quedado cerca. Un escudo tambien puede aturdirlo, como al ravager normal.
- Hordas: uno en las oleadas 4 y 5. En modo muerte, uno en la 3, 4 y 6, y dos en la 5.
- Rompe hojas y plantas igual que el ravager normal. Suelta silla, cuero y carne podrida.
- El golem zombi no se lo puede lanzar, y ahora sus golpes especiales tambien cuentan a los ravagers vivos.
- Pagina en el diario.

### El Mariscal, jefe final del Overworld (`scripts/entities/marshal.js`)
- El que manda en la fortaleza: un saqueador vivo, sin magia. Sustituye al veterano de las betas anteriores; en un mundo donde siga el vortice, aparece solo en su lugar.
- Espera de pie en la azotea, bajo el vortice. Al vencerlo se llama a `sealVortex()`: el vortice y su resplandor desaparecen para siempre.
- **Habla**: 48 frases como subtitulos sobre la barra, en los 5 idiomas (`udaw.marshal.say.*`). Presentacion la primera vez, una frase corta en los reintentos, ordenes a sus soldados, comentarios segun como vaya la pelea y sus ultimas palabras. Pegarle corta la presentacion.
- 900 de vida y **24 ataques, 8 por fase** (cambia al 65 % y al 30 %):
  - I, sable y escudo. II, se le parte el escudo y saca la pistola: disparo a quemarropa, disparo apuntado, descarga de sus soldados desde las almenas, reguero de polvora, granadas y bombas de humo. III, el estandarte: sus soldados cargan a la bayoneta en linea.
  - Al 10 % da la ultima orden: ocho golpes seguidos y despues queda agotado.
- Todo avisa con un destello en el arma y un sonido: **blanco** se bloquea, **verde** se esquiva, **ambar** se salta. Lo que llega lejos se marca antes en el suelo.
- Bloquear a tiempo, o golpearlo a la vez que pega con un sable o una alabarda, le quita la guardia. Al romperla queda indefenso 4 s y recibe un 50 % mas de daño. Tambien si embiste contra un pilar.
- Se puede vencer solo con armas vanilla o con las de polvora; desde mas de 28 bloques no se le hace nada. Sus granadas no rompen bloques.
- Varios jugadores: recibe menos daño por cada uno de mas (sin tocar su vida), va cambiando de objetivo y cada marca vale para todos.
- Si se van todos, vuelve a su sitio a los 35 s y recupera la vida, pero no las fases ya ganadas.
- Botin: sable de diamante, pistola de chispa, fragmentos de netherita, diamantes y una manzana dorada encantada.
- No depende de la fortaleza: invocado suelto pelea igual. Solo se enfrenta a jugadores en supervivencia o aventura, y avisa a quien este en creativo.
- Pruebas: `/scriptevent udaw:marshal`, `/scriptevent udaw:marshal <ataque>` y `/scriptevent udaw:marshal fase <1-3>`.

### El Nether, cerrado hasta vencer al Mariscal (`scripts/nether_lock.js`)
- Mientras gire el vortice, los portales del Overworld se apagan al encenderlos o al acercarse. Si alguien cruza igual, vuelve a donde estaba.
- Los portales del Nether siguen funcionando: quien ya este alli puede salir. Tambien se respeta el ancla de reaparicion.
- No cierra nada si el mundo aun no tiene fortaleza ni en Pacifico, donde el Mariscal no aparece.
- `/scriptevent udaw:nether` dice como esta; con `off` y `on` se quita y se pone en ese mundo.

### La fortaleza de los saqueadores (`scripts/entities/fortress.js`)
- **Una sola por mundo**, de 1100 a 1900 bloques del punto de aparicion (mas lejos si no hay sitio). Busca terreno llano, sin agua ni construcciones; si en unos minutos no hay ninguno perfecto, se queda con el mejor que haya visto, asi que siempre acaba apareciendo; vale para mundos ya empezados. Se construye cuando alguien se acerca a 420 bloques.
- Muralla con torres, campamento, cuadras de devastadores, patio de armas, segunda muralla y castillo de cuatro plantas con escaleras hasta la azotea. La genera `tools/build-fortress.py`, que comprueba que a todos los puestos se llega andando.
- 59 defensores sanos. No reaparecen: el mundo recuerda los caidos. Los 26 de los adarves no dejan su puesto y disparan hasta a 32 bloques (`udaw:sentry`); si alguien sube, pelean como los demas.
- Cinco tablas de botin (`fortress_*`). La mejor, en la ultima planta.
- Mientras viva el Mariscal llegan refuerzos cerca de quien este dentro: uno cada 10-18 s, hasta 6 vivos a la vez y 2 mas por jugador. No suben a la azotea y se acaban al cerrarse el vortice.
- El vortice de la azotea (`udaw:vortex`) se cierra al vencer al Mariscal.
- Se construye en nueve trozos, para no cargar mucho mapa a la vez. Si uno no carga, sigue por ahi mas tarde.
- Pruebas: `/scriptevent udaw:fortress` dice donde esta, o cuantos sitios ha mirado ya; con `here`, la levanta delante del jugador.

### El resplandor verde (`scripts/vortex_glow.js`)
- En las noches despejadas, cada jugador ve a lo lejos una luz verde hacia la fortaleza, desde cualquier punto de la superficie. Crece al acercarse y la tapan montes y arboles.
- El vortice se ve en 3D de cerca y como particula hasta a 150 bloques. Todo sale de `tools/generate-vortex.py` (RP).
- Prueba: `/scriptevent udaw:glow` lo muestra a cualquier hora.
- El diario suma dos paginas: el resplandor y la fortaleza.

### Arcabuz: recarga sincronizada con el sonido
- `scripts/arm_pose.js` lanza los brazos de la recarga a la vez que el sonido (`startReloadPose`) y los devuelve a su pose al terminar o soltar el boton (`endReloadPose`).
- La recarga pasa de 7 s a **7,4 s**: el segundo golpe de la baqueta suena en el 7,12 y antes se cortaba.
- La flintlock usa el mismo sistema con su propia animacion. Su recarga sigue durando 3 s.
- El canon de mano tambien, con una animacion para metralla y otra para aceite. Sus duraciones no cambian.
- Las armas de fuego ya no llaman a `animation.humanoid.crossbow_hold`, que no existe: esa llamada apagaba la pose de sujetar el arma y en tercera persona se veia el gesto vanilla de usar un item.

### Kalthoff y Lorenzoni (`scripts/repeaters.js`)
- Dos armas de repeticion que no se fabrican: solo salen en la mansion del noble, una de cada. **Kalthoff**: 8 tiros, 18 de daño, 1,3 s entre disparos. **Lorenzoni**: 6 tiros, 9 de daño, 1 s.
- Se llenan de una vez (9 s y 6 s): una pepita por tiro y 2 o 1 de polvora. Con menos pepitas se cargan los tiros que alcancen.
- Tras cada disparo se ve la palanca, en primera y tercera persona. Los tiros que quedan salen sobre la barra al disparar y al sacar el arma.
- **Atasco**: 15 % en cada disparo, salvo el ultimo. Se libera manteniendo pulsado 5 s, con una animacion distinta por arma. No se pierden tiros.
- **Rellenar**: agachado y golpeando se meten solo las balas que faltan. Usar el arma o cambiarla lo corta, y las que ya entraron se quedan.
- Sus balas no aturden al coracero ni al guerrero, para no dejarlos clavados con la cadencia.
- Modelos y animaciones: `tools/generate-repeaters.py` y `.mjs`; recarga sonora: `tools/generate-repeater-sounds.py` (todo en el RP).

### Ritmo de la horda y apariciones
- El comun baja de 0,30 a 0,24 de velocidad; minero, leñador y pala, a 0,26.
- La Velocidad I de la horda (`horde.js`) solo sale al haber golpes y dura 10 s. Antes se renovaba sin parar a todo zombi a menos de 64 bloques de un jugador.
- `common_pack.js`: el comun sale en grupos de 2 a 4, con un tope de 12 cerca del jugador. Antes eran siempre 5 y sin tope real.
- El zombi TNT (5) y el leñador (8) ya tienen peso de aparicion; del TNT, 2 como mucho bajo tierra.
- En el oceano, abordador y pescador bajan de 100 a 60 y salen de 1 a 3, para dejar sitio a los nuevos.

### Zombis del mar
- **Lastre** (`ballast.js`): camina por el fondo, se impulsa hasta 9 bloques, agarra a quien nade por encima y lo hunde. Suelta con 3 golpes o 9 de daño y queda aturdido (recibe el doble). Como mucho sujeta 7,5 s.
- **Calafate** (`caulker.js`): se pega bajo el barco y le quita 5 de casco cada 2 s. Se oye a bordo y sale un aviso. Nunca baja el casco del 20 %; pegarle lo interrumpe. Maximo 2 por barco, y solo si hay alguien cerca.
- **Mina** (`drift_mine.js`): flota hacia barcos y nadadores y revienta al tocarlos o al morir. Al casco le quita siempre 45. Unas hacen saltar a otras. Respeta `mobGriefing`.
- **Farolero** (`lantern_bearer.js`): solo aparece en el oceano las noches de niebla. Su luz parece un barco; a 13 bloques se descubre y salen de 3 a 6 ahogados alrededor.
- Lastre, Calafate y Mina aparecen en los oceanos, con menos frecuencia que el abordador.
- `sea_kit.js` reune lo comun: flotar, nadar a velocidad fija y medir distancias al casco.

### Mansion del noble (`scripts/entities/manor.js`)
- Estructura nueva y rara en llanuras: patio con barricada, comedor, vestibulo, armeria, dormitorio, estudio, torre y sotano. La puso un noble que pagaba armas para la guerra; sus guardias cayeron y siguen de guardia.
- 11 enemigos repartidos por salas: soldados infectados, zombis comunes y el golem zombi en el sotano. Cada sala se llena al entrar y quien muere no vuelve.
- La marca de la casa hace ademas de spawner: mientras el golem siga vivo llega un refuerzo cada 10-18 s a la sala del jugador, fuera de su vista y con un maximo de 5 vivos (2 mas por jugador extra). Al matar al golem se acaban, y solo entonces la llave abre la reja.
- La llave (`udaw:manor_key`) esta en el dormitorio y abre la reja de la camara. Sin ella no se pueden romper ni la reja ni el cofre.
- En el estudio hay una carta firmada, traducida a los 5 idiomas.
- Botin en `loot_tables/chests/manor_*.json`. La Lorenzoni sale siempre en el estudio y la Kalthoff en la camara.
- La casa y el sotano los genera `tools/build-manor.py`. El sotano lo coloca el script cuando se acerca un jugador.
- Para probarla en terreno llano y despejado: `/scriptevent udaw:manor`.

### Zombis: cada uno estorba a su manera
- `scripts/entities/zombie_kit.js` reune lo comun: turnos, movimientos que se cortan solos, indefensos (doble dano) y presos. La postura viaja al cliente en `udaw:act`.
- **Lancero** (`lancer.js`): baja la lanza, avisa y carga en linea recta. Si falla y da contra un muro se queda clavado 3,5 s recibiendo el doble de dano. Se quitan sus grupos y eventos `ch:`, que apuntaban a componentes inexistentes.
- **Comun** (`zombie_common.js`), sorteado al aparecer: sin piernas (12 %, cabe por huecos de un bloque y frena al golpear), agarrador (12 %, te sujeta hasta 3,5 s y llama a los de alrededor; suelta con 5 de dano) y el que se hace el muerto (8 %, solo si nadie lo ve aparecer). Los que ya estaban en el mundo siguen normales.
- **Pala** (`digger.js`): cava, avanza bajo tierra blanda como un monticulo y sale debajo de ti. Golpear el monticulo lo saca aturdido.
- **TNT** (`barrel_thrower.js`): el 40 % lanza el barril encendido y sigue a punetazos. Con fuego explota casi en el acto y hiere a los suyos. Respeta `mobGriefing`.
- **Flechas e incendiario** (`archers.js`): tres arqueros o mas sueltan una lluvia de flechas avisada con un circulo; no lo intentan si estas a cubierto. Con un incendiario cerca las flechas arden. El incendiario que muere ardiendo deja un charco de fuego que no quema bloques.
- Se combinan: el lancero carga antes contra quien este agarrado, y una flecha ardiendo revienta a un zombi TNT.
- Cadaveres propios para el sin piernas, el que muere tumbado y el TNT sin barril.
- Abordador y pescador: mismo fallo de prioridades que los soldados (`melee_attack` detras de `move_towards_target`), corregido. Ya no escriben mensajes de depuracion en la consola.
- Para probar los comunes: `/summon udaw:zombiecomun ~ ~ ~5 0 0 udaw:spawn_legless` (o `udaw:spawn_grabber`, `udaw:spawn_feigner`).

### Arreglos tras la primera prueba
- Los soldados infectados ya golpean: `move_towards_target` tenia mas prioridad que `melee_attack` y se movian alrededor del objetivo sin llegar a atacar.
- La explosion del zombi TNT respeta la regla `mobGriefing`: en `false` hace el mismo daño, pero no rompe bloques.
- El cuerpo de un zombi soldado abatido conserva su aspecto de zombi; antes se veia como el soldado vivo.
- Bayoneta: el cambio espera 3 ticks tras el gesto y la ranura de la espada se vuelve a enviar medio segundo despues, para que no queden espadas fantasma. La espada vuelve a la ranura de la que salio si sigue libre.
- Las balas y granadas de los saqueadores ya no hieren a otros saqueadores. El filtro miraba a quien dispara (`other`) y no a la bala (`damager`); ademas, `pillager.js` cancela ese daño.

### Patrulla de pillagers (`scripts/entities/patrol.js`)
- Un oficial y de 3 a 5 soldados marchan en dos filas por el mundo, de dia y lejos de aldeas, cada dos o tres dias de juego. Un cuerno lejano avisa de que han llegado.
- Al ver a un jugador, zombi, soldado, golem o aldeano forman una linea. El oficial levanta el sable 1,4 s y al bajarlo disparan todos a la vez. Mientras recargan los cubre el.
- Si te escondes a 7-18 bloques, un soldado tira una granada con mecha de casi 3 s. Hiere, pero no rompe bloques.
- Si te echas encima rompen la formacion y pelean cuerpo a cuerpo; al alejarte vuelven a formar. Si matas al oficial, parte de los soldados huye.
- El oficial de una patrulla suelta ademas polvora, pepitas de hierro y, una de cada cuatro veces, su sable.
- El script solo coloca puestos invisibles (`udaw:patrol_post`); el camino lo hace el motor. La IA normal del soldado y del oficial pasa al grupo `udaw:free`.
- Para probarla: `/scriptevent udaw:patrol`.

### Bayoneta para el arcabuz (`scripts/bayonet.js`)
- Agachado, mirando al suelo y con click derecho se acopla la primera espada de la barra rapida; repetir el gesto la devuelve con su desgaste, nombre y encantamientos. Vale cualquier espada vanilla, tambien la de cobre.
- Al golpear se turnan un tajo hacia abajo y otro hacia arriba: daño de la espada (+1 el de abajo), 5,5 bloques de alcance, 1 s por golpe y 2 enemigos en linea. No golpea a los tuyos ni atraviesa paredes, y no se puede usar mientras se recarga.
- Filo, Aspecto igneo e Irrompibilidad de la espada cuentan. Se desgasta la espada, no el arma; si la espada se rompe, el arcabuz sigue entero, y si se rompe el arcabuz, la espada vuelve al jugador.
- Son 21 items ocultos (7 materiales por 3 estados del arma) en `items/arcabuz_bayonet/`. Los genera `tools/generate-bayonet.py` del resource pack a partir de los tres del arcabuz: si cambias esos, vuelve a ejecutarlo.

### Soldado y oficial saqueadores (`udaw:pillager_soldier`, `udaw:pillager_officer`)
- El pillager con arma de fuego se separa en dos, vestidos de negro y rojo al estilo del siglo XVI: el soldado, con morrion, peto y bandolera de cargas; el oficial, con sombrero de ala ancha, gorguera, banda y capa. Siguen sustituyendo al 10 % de los pillagers vanilla (uno de cada cuatro es oficial).
- Soldado: 24 de vida, arcabuz, 7,4 s de recarga y culatazo de 4 si te pegas a el. Oficial: 32 de vida, flintlock con 3 s de recarga y sable de 7 de cerca, con tres tajos.
- La recarga usa las animaciones del jugador, con su sonido. Si se le interrumpe de cerca, empieza de nuevo.
- El sustituto hereda la raid o la patrulla del pillager que reemplaza. Los capitanes ya no se reemplazan y conservan el estandarte.
- `udaw:pillager` sigue existiendo solo para mundos viejos: al cargarse se convierte en uno de los dos.
- `tools/generate-pillager-troops.py` (resource pack) genera modelos, texturas y animaciones.

### Alabarda: combate propio
- Mismo manejo que los sables: click izquierdo ataca y click derecho cambia de tajo (↑ ↓ ← →). `scripts/sable_combat.js` tiene ahora un perfil por arma.
- Mas lenta (1,5 s por tajo; el sable, 1,2 s) y con mas alcance: 8,5 bloques ↑, 8 ↓ y 7 los barridos (el sable, 6 y 5).
- ↑ hace 15 de daño a 3 en linea. ↓ hace 9 y levanta por los aires. ← y → hacen 11, alcanzan a 5 y empujan hacia fuera.
- No golpea a aldeanos, soldados, medico, mascotas ni a la montura, y no atraviesa paredes.
- Se quita `minecraft:piercing_weapon`: el daño lo aplica el script en el momento del impacto, como en los sables. El golpe antiguo salia al conectar y repetia un tajo del sable.

### Barco fantasma (`scripts/entities/ghost_ship.js`)
- Aparicion rara en el mar, sin pelea: un barco con los faroles encendidos pasa de largo unos 40 segundos y la tripulacion se gira a mirar. Casi seguro si se navega en una noche de niebla; cerca de 1 de cada 5 noches si esta despejado, y despues dos dias de espera.
- Se deshace al acabar su ruta, si alguien se arrima o si le disparan. No tiene choque, ni daño, ni botin.
- Mientras pasa no aparecen barcos enemigos, y no sale si ya hay uno cerca.
- Para probarlo, cerca del mar: `/scriptevent udaw:ghost_ship`.

### Noches de niebla (`scripts/mist.js`)
- Desde el tercer dia, una noche de cada nueve o diez entra una niebla espesa poco a poco y se va al amanecer. Despues hay al menos tres noches despejadas. Se sortea una vez por noche y aguanta reinicios.
- No llega bajo tierra ni a otras dimensiones. Es la niebla del juego, por capas: sin entidades ni particulas, y sin comandos mientras no cambia.
- A los zombis se les oye antes de verlos: el quejido viene de un zombi real que esta cerca.
- El jinete que observa aparece mas a menudo y mas cerca (19-25 bloques), en el limite de lo visible.
- Para probarla: `/scriptevent udaw:mist`; otra vez para quitarla.

### Batallas lejanas (`scripts/distant_battle.js`)
- Una noche de cada cuatro, mas o menos, se oye un combate de cerca de un minuto: la horda, tiros sueltos, descargas, cañon, la carga del coracero, golpes de metal y gritos, cada vez mas apagado. Cada batalla es distinta y puede acabar bien o mal.
- Viene de un punto fijo del mundo: todos los jugadores la oyen del mismo lado. Solo es sonido. Con niebla es mas frecuente.
- Para probarla: `/scriptevent udaw:battle`.

### Los caidos vuelven (`udaw:zombie_soldier`)
- Espadachines, piqueros y mosqueteros tienen nombre propio. Si un zombi mata a uno, su cuerpo queda en el suelo 12 s y tiene un 60 % de levantarse como zombi, con el mismo nombre y su arma. Los ultimos 3 s se sacude.
- Se evita quemando el cuerpo (la botella de aceite sirve) o si el medico llega a tiempo.
- 28 de vida y 5 de daño. El mosquetero golpea con la culata: ningun zombi usa armas de fuego, salvo el coracero.
- Si se levanta y pasa un minuto sin jugadores a 72 bloques, se marcha y vuelve en una raid, desde la oleada 2 y como mucho dos por oleada, con un aviso que dice quien es. Se recuerdan 12.
- Deja una placa (`udaw:dog_tag`) con su nombre, su oficio y el dia en que cayo, para colgarla en un marco.
- Al usar la placa sobre un aldeano, la entrega a la familia y da de 2 a 4 esmeraldas (`scripts/dog_tags.js`). La propia placa lo explica.

### Medico de la plaga (`udaw:plague_doctor`)
- Llega con el cuerno de batalla, uno por llamada. El del huevo se recluta con un lingote de oro.
- No pelea y huye de los monstruos. Va hasta la tropa mas herida (por debajo del 75 %) y le cura 8 de vida.
- Al jugador le basta con tenerlo a 7 bloques: 2 corazones y 8 puntos menos de infeccion, como mucho cada 35 s.
- El olor del remedio atrae a los dos zombis mas cercanos: hay que protegerlo.
- El camino hasta el paciente lo hace el motor, persiguiendo la etiqueta `udaw_patient`.

### El jinete te observa
- Evento raro (`udaw:headless_watcher`): de noche y al raso, el jinete aparece a 30-44 bloques, quieto y mirandote. No ataca, no es jefe y no tiene musica. Un relincho lejano es la unica pista.
- Se desvanece si lo miras 4 s, si te acercas a menos de 20 bloques o si le disparas: la bala o flecha no llega a tocarlo.
- 3 % por minuto de noche y dos dias de juego de espera por jugador. Para probarlo: `/scriptevent udaw:watcher`.

### Nuevo enemigo: Golem zombi (`udaw:zombie_golem`)
- Un zombi metido en el cascaron de un golem de hierro. 80 de vida, no retrocede con los golpes y sube bloques.
- **Origen**: si un no muerto (zombi, esqueleto, ahogado...) mata a un golem de hierro, el zombi mas cercano, a 12 bloques como maximo, se mete dentro y lo levanta. No pasa con otras muertes (lava, caida), asi que no afecta a las granjas de hierro. Los zombis con nombre no se usan.
- **Balas**: el 65 % rebota sin hacer daño; el resto entra a la mitad y lo aturde 3 s. Aturdido recibe el daño completo. Al levantarse, durante 4 s las balas solo rebotan. Las balas de cañon siempre lo aturden.
- **Ataques**: puñetazo que lanza por los aires, golpe sismico (se esquiva saltando) y embestida (si choca con un muro se aturde el solo).
- **Lanza zombis**: agarra a un zombi cercano y lo tira. Si no hay ninguno saca uno de la tierra, 3 veces como maximo en su vida. Aturdirlo o matarlo se lo quita de las manos.
- **Raid**: 1 en la oleada 5; en modo muerte 1 en la oleada 4 y 2 en la 5. No aparece de forma natural.
- Da 5 de experiencia y 5 puntos de infeccion por golpe, como el coracero. Suelta hierro, carne podrida y a veces una placa pesada o una amapola.
- Modelo a tamaño de golem con las texturas originales reutilizadas, 13 animaciones y restos propios al morir.

### Jinete sin Cabeza: escalones, rivales y cinco ataques
- **Ya sube bloques**: le faltaba `minecraft:variable_max_auto_step`, y su salto de obstaculos miraba `block.isSolid`, que no existe en la API, asi que nunca saltaba. Si aun asi se queda parado ante un bloque, salta; tambien durante la embestida.
- **Inmune sin su calabaza**: mientras no la tenga no recibe daño y hay que encontrarla y romperla. Cae siempre en suelo accesible (antes podia quedar en la copa de un arbol) y tambien vale romperla con una explosion.
- **Se defiende de NPC y mobs**: quien lo golpea, tambien a distancia, es su rival durante 20 s y le afectan todos sus ataques. Elige objetivo por cercania y por el daño que le hacen. Ignora a sus esbirros y a los jugadores en creativo o espectador.
- **Ataques nuevos**: hacha bumeran, aliento infernal y coz (fase 1), cosecha maldita (fase 2) y la Caceria Salvaje (fase 3).
- En la lluvia de fuego caen calabazas de verdad, y la onda de cada estallido va sobre el suelo.
- No repite el mismo ataque dos veces seguidas si tiene otro disponible.
- Los anillos de fuego y humo son un solo emisor en lugar de una particula por punto: la lluvia de fuego pasa de unos 700 envios a 200, y el suelo maldito de 630 a 120.
- La barra de jefe usa el nombre traducido de la entidad; antes salia siempre en español.

### Pillagers con cañon: modelo actual
- Llevan el mismo cañon que `udaw:cannon` en vez del antiguo, con el mismo tamaño y posicion: al separarlos de un golpe ya no cambia de aspecto.
- Animaciones ajustadas al cañon nuevo: la varita entra por la boca, empujan desde fuera de las ruedas y giran las dos.
- El disparo sale de la boca del modelo.

### Barco: andanadas, tripulacion y modelo
- **Tripulacion util**: cualquier jugador sentado a bordo dispara el costado al que mira con el mechero, y cada jugador de mas acorta la recarga un 15 % (hasta tres).
- **Punteria**: se compensa la velocidad del barco (a toda vela el tiro se iba 8 bloques), los cañones siguen al blanco durante la andanada y los pasajeros ya no tapan la mira.
- Mirando a proa o a popa ya no se gasta la andanada: avisa de que hay que mirar a un costado.
- Las balas salen de los cañones del modelo, y cada cañon tiene su retroceso.
- Las balas del jugador salen cada 11 ticks (antes 4), para que un golpe no anule al siguiente.
- Indicador de babor, casco y estribor, y trayectoria visible para quien apunta con el mechero.
- El casco se repara a flote con tablones, hierro o lana (+20 de vida por unidad). Por debajo del 50 % echa humo; por debajo del 25 % arde y navega un 30 % mas lento.
- La vida del barco saqueador se muestra de 100 a 0 (antes se rendia al 35 %).
- **Modelo**: de 10.238 a 2.855 poligonos y textura de 1024x512 a 512x256, con el mismo aspecto.

### Particulas de polvora, fuego e impacto
- Humo de arma, nube de cañon, estela de bala, humo de casco, polvo, salpicadura, llamarada, goteo de fuego, chispas, destello y astillas: cada una se mueve a su manera y comparten texturas ya existentes. `scripts/fx.js` las lanza con direccion.
- **Arreglado**: `udaw:fire` era un emisor en bucle que no terminaba nunca, y las balas incendiarias soltaban uno cada 4 ticks.
- `udaw:gun_smoke` duraba 30 segundos; ahora, unos 2.

### Minero, lenador y constructor: mucha menos carga
- **Los tres comparten un solo sistema**: `scripts/entities/siege_zombies.js` sustituye a `zombie_miner.js` y `zombiewc.js`, y `scripts/siege.js` se reescribe con un A* comun.
- La ruta calculada **se reutiliza** varios pasos: antes se tiraba entera despues de romper o poner un solo bloque.
- Cada tipo de bloque se clasifica una vez y la busqueda trabaja sobre numeros. Si el objetivo esta fuera de la zona de busqueda ya no se agotan todos los nodos.
- Cada zombi tiene su propio reloj, asi que el trabajo se reparte entre ticks. Sin presa cerca no se mira ningun bloque, y nada se guarda en el mundo (antes, dos propiedades por zombi cada 10 ticks).
- Se apaga el registro de depuracion de `siege.js`, que escribia en el log en cada paso.
- **Arreglado**: el constructor solo se registraba con `entitySpawn`; ahora tambien al cargar el chunk o el mundo.
- **Arreglado**: la hierba, las flores y las antorchas contaban como pared. Ya no los paran.
- El minero y el lenador ya no trazan rutas por dentro de la lava.

### Canon de mano: la ultima botella de aceite
- Recargar con la **ultima botella** ya no convierte el arma en metralla cargada. El canon cargado con aceite conserva su modo hasta disparar; al disparar sin mas botellas vuelve a metralla.

### Ragdoll procedural (sustituye a las 9 caidas pre hechas)
- `scripts/corpse.js` ya no elige una variante de animacion: le da al cliente la **direccion del golpe** (`udaw:corpse_push_yaw`), su **fuerza** (`udaw:corpse_push`) y una **semilla** (`udaw:corpse_seed`), y el Resource Pack simula la caida en Molang. Se retiran `corpse_dir`, `corpse_tilt`, `corpse_yaw_speed` y `corpse_variant`.
- El zombi cae **en direccion contraria a quien lo mato**: un golpe por la espalda lo tira de bruces y uno lateral, de lado. Las explosiones empujan con mas fuerza.
- Se escribe una sola property por tick mientras desliza (antes dos).
- Arreglado: un cadaver quieto cerca de una muerte nueva se volvia a preparar y podia quedarse con el empujon del otro.

### Arreglos
- **Sables**: los cadaveres, proyectiles y la cubierta de los barcos ya no gastan la penetracion del tajo, y los enemigos de delante tienen prioridad sobre los de la espalda.
- **Infeccion**: el Nether no aceleraba la infeccion (se comparaba con `nether` y la API devuelve `minecraft:nether`).
- **Zombi TNT**: la busqueda usaba `typeId`, que no es un filtro valido, y recorria todas las entidades cada 2 ticks. Ademas, el efecto de inicio de la explosion se repetia en bucle porque el barrido de una dimension olvidaba a los de las otras.

### Sables: el tajo responde al INPUT y el alcance es mucho mayor
- **El action bar del modo es solo la flecha** (↑ ↓ ← →): se quita el texto ("Tajo hacia arriba", "Corte de izquierda a derecha"...) para no tapar los mensajes del resto del pack. Las claves de texto de los modos se retiran del Resource Pack.
- **Los tajos de arriba y abajo se estiran hacia delante**: pasan de 4,5 a **6 bloques** de alcance (arc 3,2).
- **Los tajos laterales barren mucho mas ancho**: la hoja va de lado a lado, asi que su anchura lateral pasa de 3 a **4,5 bloques** (alcance 5 bloques), y a cuerpo a cuerpo barren todo alrededor (2,5 bloques).
- **El tajo ahora arranca con el click izquierdo (input), no "al golpear"**: se usa `world.afterEvents.playerSwingStart` con `swingSource = "Attack"`, el mismo evento que usa la **espada desalmada de Conflict Honor**. Antes el tajo solo salia al conectar con una entidad o con un bloque (y en el aire no hacia nada), asi que la animacion con su anticipacion llegaba tarde.
- Para que ese evento exista, el pack pasa de **@minecraft/server 2.4.0 a 2.7.0**: la 2.4.0 **no tiene ningun evento de balanceo del jugador** (no hay `playerSwingStart` ni `EntitySwingSource`). El resto del pack sigue igual: `tools/audit-imports.mjs` y `tools/simulate-load.mjs` ahora leen la version del manifest, asi que siempre comprueban la API que el pack declara realmente.
- **Se quitan la particula y el sonido provisionales**: la particula `udaw:headless_slash` (la de la alabarda) y el sonido `item.trident.riptide_1` dejan de usarse en el sable. Quedan marcados con `TODO` para poner los definitivos.
- **Alcance mucho mayor y mas facil de acertar** (antes 3 bloques, casi imposible golpear): el tajo barre **4,5 bloques** y, a **cuerpo a cuerpo (2,2 bloques)**, barre todo alrededor, como la espada desalmada. Ademas se puede alcanzar a un enemigo que este un poco detras y se ignoran items, flechas y orbes de XP.
- El golpe del motor (base + Filo) se devuelve **entero** desde `entityHurt`, asi que el dano total sigue siendo exactamente el del modo.
- Arreglado `blendTime` -> **`blendOutTime`** en `playAnimation` (`blendTime` no existe en la API) y se anade `stopExpression` para que el tajo termine limpio.

### Arreglo: el addon entero habia dejado de funcionar
- **Un solo import inexistente tumbaba TODOS los scripts del addon**: `scripts/sable_combat.js` importaba `EntityEnchantableComponent` de `@minecraft/server`, y ese nombre **no existe** en la API 2.4.0 (el componente de los items es `ItemEnchantableComponent`). Cuando un import no resuelve, Bedrock no carga el bundle de scripts: por eso no funcionaba nada y todos los componentes custom (`udaw:sable`, `udaw:arquebus`, `udaw:hand_cannon`...) salian con "not registered in script but used on ...".
- El sable ya usa `ItemEnchantableComponent` ✓. Ademas, dos imports localesaban la extension ("./mathUtils" y "../globalVar/mathUtils"): ahora se escriben con ".js".
- **Dos herramientas nuevas** para que esto no se repita:
  - `tools/audit-imports.mjs`: comprueba que todo lo que se importa existe de verdad, tanto en la API 2.4.0 como en los modulos locales del pack.
  - `tools/simulate-load.mjs`: carga el bundle entero de scripts con un stub de la API (igual que haria Bedrock) y avisa si algo falla al arrancar.

### Sables: 4 modos de tajo y dano por script
- Nuevo script `scripts/sable_combat.js`: el combate de los sables deja de ser un golpe generico y pasa a tener **4 modos de tajo**.
  - **Click izquierdo**: arranca el tajo del modo actual, con su animacion de tercera persona (`animation.humanoid.sable_tpp_up|down|left|right`) y su anticipacion. **El dano lo aplica el script, no el arma**: los 3 items pasan a `minecraft:damage: 0`.
  - **Click derecho** (usar el item): **cambia de modo**. El modo actual se ve en el **action bar con una flecha** (↑ ↓ ← →), sin texto. El ciclo es right → up → down → left → right y el modo inicial es "right" (dano base, un solo objetivo).
  - **Solo un tajo a la vez**: mientras dura, el jugador lleva **debilidad 10 sin particulas** y no puede encadenar otro. Las 4 animaciones duran lo mismo (1,1667 s), asi que la debilidad cubre el tajo entero.
- **El dano sale en el fotograma de impacto de cada animacion**: up **0,50 s**, down **0,30 s**, left **0,50 s** y right **0,60 s**.
- **Estadisticas por modo**, sobre el dano del sable (cobre 6, hierro 7, diamante 8):
  - **down**: **−2** de dano y **penetracion 3** (la hoja alcanza a 3 enemigos, de cerca hacia atras).
  - **up**: **+2** de dano y **penetracion 2**.
  - **left** y **right**: el **dano base** del sable y un solo objetivo.
- El arco de cada tajo se calcula desde el jugador (hacia delante, con la anchura y la altura que barre la hoja en ese modo) y **Filo (Sharpness)** suma su bonus al dano del script, que antes ponia el motor.
- El motor aun aplica su golpe base (1 de dano) en el momento en que detecta el impacto: **se devuelve** desde `entityHurt`, asi que el objetivo no pierde vida hasta el fotograma del tajo y el dano total es exactamente el del modo.
- Los items pierden el `minecraft:cooldown` de 5 s (bloqueaba el click derecho durante 5 s) y el sable de diamante pierde el `use_animation: brush`, que era la animacion del antiguo ataque con click derecho.

### Sonidos: los zombis vuelven a hablar
- **Los 35 bancos `.fsb` del Resource Pack se convierten a `.ogg` (Vorbis)**. Bedrock solo reproduce ficheros `.ogg`, y `sound_definitions.json` apuntaba a rutas sin extension (`sounds/mob/zombie/say1`) que solo existian como `.fsb`: el motor nunca encontraba el audio y **no se oia ni un grunido ni el golpe de los zombis**. El cambio es del Resource Pack (commit propio, pusheado antes que este).
- **Dos zombis mudos**: `udaw:zombie_fisher` y `udaw:zombie_boarder` no tenian `minecraft:ambient_sound_interval` en su entidad ni entrada en `entity_sounds.json`. Ahora los dos tienen voz.
- El sonido de cura (`udaw.zombie.remedy`) se reproduce cuando comer **baja de verdad** la infeccion: antes el audio estaba en el pack pero no se cableo nunca.

### Horda: el jugador es el blanco y la horda llega de lejos
- **El fallo de raiz: `entity.target` NO existe en la API 2.4.0.** El script asignaba el blanco con `entity.target = jugador`, pero en `@minecraft/server` 2.4.0 `Entity` no declara ninguna propiedad `target`: la asignacion solo creaba un campo JS inerte y **la horda no alertaba a nadie**. A eso se sumaba `reselect_targets: false`, que dejaba cada zombi clavado en su primer objetivo (el aldeano que se cruzaba por el camino) - de ahi que solo una parte de la manada se diera la vuelta.
- El blanco lo pone ahora **la IA nativa**, con **un solo** `minecraft:behavior.nearest_attackable_target` (prioridad 0) en los 15 zombis y las familias **en orden**, igual que en el zombi vanilla:
  - **Jugador** (radio **64**, `must_see: false` -detectan al jugador aunque no lo vean- y `reselect_targets: true`): **si hay un jugador en rango, el zombi va a por el aunque tenga un aldeano al lado.**
  - Despues, en el mismo componente: **ilagers** (vindicadores, saqueadores, evocadores y ravagers), **aldeanos**, **golems de nieve**, **golems de hierro** y **brujas** (radio 32).
  - `minecraft:behavior.hurt_by_target` (prioridad 1) sigue siendo la replica.
- **El bug que hacia que solo te atacaran si les pegabas primero**: el grupo `udaw:hunt_mobs` (creado en la version anterior) tenia su propio `minecraft:behavior.nearest_attackable_target` con prioridad 2, y **un component group SOBRESCRIBE el componente base**: al activarlo con `minecraft:entity_spawned` el motor se quedaba con el de prioridad 2 (solo aldeanos y similares) y el unico objetivo que ganaba era `hurt_by_target` (prioridad 1), o sea, "el que me ha pegado". El grupo se elimina y todos los objetivos viven en un unico componente.
- **La onda de alerta pasa de 32 a 64 bloques** (8 bandas de 8, 4 s de viaje) y el radio del director sube de 40 a 64: la horda tarda mas en llegar, pero llega entera.
- El script ya no intenta forzar objetivos (no existia la propiedad): **marca** a los zombis que alcanza la ola y a los que rodean al foco, **girandolos hacia el jugador** (`Entity.lookAt`) y dandoles **prisa (speed I durante 20 s)**. Asi se ve la mente colectiva: la manada entera se vuelve a la vez y viene de lejos.
- El director elige como **foco al jugador mas amenazado** (el que tiene mas zombis encima), no al que ya tenia un zombi clavado.
- El script queda mas barato: se eliminan las escrituras de objetivo que no hacian nada, las consultas siguen siendo siempre espaciales y hay un presupuesto de 48 escrituras por tick.

### XP al morir: ahora en orbes de verdad
- **Los zombis no daban XP**: al morir se transforman en cadaver (`minecraft:on_death` -> `udaw:become_corpse` -> `minecraft:transformation`) y en ese camino el motor reparte el **loot pero no la experiencia**. La transformacion se come la XP.
- Ademas, la solucion provisional (`Player.addExperience`) metia la XP como **numero plano**: **Reparacion (Mending) no funcionaba**, porque ese encantamiento consume orbes de XP.
- La XP son ahora **orbes de verdad**: en el punto de la muerte se crea una entity donante invisible (`udaw:xp_donor`) que se mata al instante. Al morir "normalmente" (sin transformacion) el motor le suelta **sus orbes**, que el jugador recoge como los de cualquier mob. **Mending vuelve a funcionar.**
- Cantidades: 3-5 XP al azar (5 fijos para el coracero, con `udaw:xp_donor_big`). Solo se paga si lo mato un jugador (golpe directo o proyectil); si el zombi muere por lava, caida o fuego, no hay XP para nadie.
- Se mantiene fuera `minecraft:experience_reward` de los 15 zombis: con la transformacion no serviria de nada y, si el motor cambiase de opinion, daria XP doble.
- Nuevas entities (invisibles, viven un tick): `entities/xp_donor.json` y `entities/xp_donor_big.json`.

### Zombis: vuelven a subir un bloque
- `udaw:zombiecomun` y `udaw:pillagerzombie` navegaban con `minecraft:navigation.climb` con `can_jump: false`, y `udaw:evocatorzombie` con `minecraft:navigation.walk` y `can_jump: false`: **no podian subir ni un escalon** y se quedaban atascados contra el suelo.
- El pescador (`udaw:zombie_fisher`) era el caso raro: **`can_jump` era true pero le faltaba `minecraft:jump.static`**, el componente que da la potencia del salto, y `minecraft:can_climb` para las escaleras. Sin el no tenia forma de saltar.
- Los 15 zombis tienen ya `can_jump: true` en su navegacion, `minecraft:jump.static` (0.42) y `minecraft:can_climb`.

### Infeccion: reglas nuevas
- **Puntos por golpe** (todos suben 2): el comun y los de su categoria (minero, pala, wc, igniter, fisher, boarder, tnt y los vanilla) dan **3**; los especializados (arquero, lanza, plaga, pillager, vindicador, evocador) dan **4**; el **coracero da 5**.
- **Romper bloques** quita **1 punto** con un 20 % de probabilidad (antes quitaba 4).
- **Poner bloques ya no penaliza**: se elimina la regla de -1 punto con 50 % de probabilidad.
- **Agacharse ya no penaliza**: se elimina la regla de -2 puntos con 20 % de probabilidad.

### Ragdoll de muerte
- Nuevo script `scripts/corpse.js`: al morir un zombi **se convierte en una entity cadáver** que reproduce una animación de colapso (ragdoll simulado, sin motor de física).
- El ragdoll se aplica a **los 15 zombis** del pack (family `zombie`). Los 3 primeros (`udaw:zombiecomun`, `udaw:zombie_cuirassier` y `udaw:zombierange`) validaron el sistema y los 12 restantes se han añadido después:
  - `udaw:zombieminer`, `udaw:zombie_lance`, `udaw:zombie_igniter`, `udaw:zombie_shovel`, `udaw:zombiewc`, `udaw:zombie_fisher`, `udaw:zombie_boarder`, `udaw:plzombie`, `udaw:pillagerzombie`, `udaw:vindicatorzombie`, `udaw:evocatorzombie` y `udaw:zombietnt`.
  - Quedan fuera a propósito `udaw:zombie_villager_v2` (no es de la family `zombie` y su evento `villager_converted` lo transforma en aldeano: un cadáver rompería esa mecánica) y cualquier otra mob del pack.
- **El zombi se transforma en el cadáver en el sitio** (`minecraft:on_death` + `minecraft:transformation`), igual que el aldeano que se convierte en aldeano zombi. Al sustituir la entidad durante la fase de "dying" se cancelan la caída vanilla de 90 grados y el humo de la muerte.
  - La muerte sigue siendo real: el motor da el **loot exactamente igual** que antes. (La XP no: la transformacion se la come, y por eso hace falta el donante de orbes de la seccion de XP.)
  - Si el motor no llegara a aplicar la transformación, el script crea el cadáver a mano tras unas décimas (reserva).
- **Física nativa del motor** (como los cubos de azufre): el cadáver tiene `minecraft:physics` con colisión y gravedad, `minecraft:collision_box`, `minecraft:pushable_by_entity` y `minecraft:pushable_by_block`. El motor integra el impulso, frena solo, choca con las paredes y se puede empujar; el corpse cae al suelo desde donde muere el zombi.
  - Sin `minecraft:knockback_resistance`: el empujón se nota completo (antes la resistencia lo amortiguaba).
- **Físicas simuladas estilo Conflict Honor**: el cadáver hereda la **velocidad y la dirección** del zombi al morir (el empujón del arma), se frena con rozamiento durante ~1.5 s y gira despacio mientras se desliza.
  - **Impulso base garantizado**: al entrar en estado "dying" el motor reinicia la velocidad del zombi a 0, así que el cadáver no podía depender solo del empujón. Ahora sale siempre disparado con un **impulso base de 0.35 bloques/tick** (~7 bloques/s, casi 2 bloques de recorrido): si hay empujón real se respeta su dirección y su magnitud (con ese mínimo), y si no lo hay, el corpse sale **hacia atrás**, como un zombi que recibe un disparo de frente.
  - Sin motor de física en la capa visual: toda la capa es Molang. El script sólo escribe tres *entity properties* (`udaw:corpse_flap`, `udaw:corpse_dir`, `udaw:corpse_yaw_speed`) que el Resource Pack lee con `q.property(...)`.
  - La velocidad normalizada usa **0.3 bloques/tick** como referencia (antes 0.6): con 0.6 un empujón normal solo daba la mitad de la respuesta de las capas físicas.
  - La dirección del empujón se conserva al frenar el cadáver, para que las extremidades se relajen en la orientación correcta.
- La pose en la que queda el cadáver **varía aleatoriamente en cada muerte** (`udaw:corpse_tilt`): cada uno se tumba en un punto ligeramente distinto.
- **9 variantes de caída** elegidas al azar en cada muerte (`udaw:corpse_variant`, 1..9): de espaldas, de frente, de lado izquierdo/derecho, de espaldas con giro, enrollado hacia delante, apoyado de lado y caída de bruces lenta. El Resource Pack elige la animación con entradas condicionales en `scripts.animate` según la property; si la property no llegara, se usa `fall_back`.
- Los cadáveres no se pueden dañar y se autodestruyen a los **15 segundos** (`minecraft:timer`).
- Límite de **16 cadáveres vivos** simultáneos para que una oleada no llene el mundo de cuerpos.
- **El loot no cambia**: la entity cadáver es puramente visual (la XP si necesita el donante de orbes de la seccion de XP).
- Nuevas entities: `entities/corpse_zombiecomun.json`, `entities/corpse_zombie_cuirassier.json`, `entities/corpse_zombierange.json`, `entities/corpse_zombieminer.json`, `entities/corpse_zombie_lance.json`, `entities/corpse_zombie_igniter.json`, `entities/corpse_zombie_shovel.json`, `entities/corpse_zombiewc.json`, `entities/corpse_zombie_fisher.json`, `entities/corpse_zombie_boarder.json`, `entities/corpse_plzombie.json`, `entities/corpse_pillagerzombie.json`, `entities/corpse_vindicatorzombie.json`, `entities/corpse_evocatorzombie.json` y `entities/corpse_zombietnt.json`.

### Asedio e infeccion: escalada de verdad
- **El asedio escala por TIPO, no por cantidad**: el numero de zombis de cada oleada no cambia, pero su mezcla si. Antes las cinco oleadas normales usaban la misma bolsa al azar (7/10 comun, 1/10 arquero, 2/10 lanza) asi que la oleada 5 era una copia de la 1; ahora cada oleada introduce un tipo nuevo y sube la proporcion de los mas peligrosos.
  - Modo normal: O1 solo comun; O2 mete arquero y minero; O3 mete lanza y *wc*; O4 mete plzombie, pala y los 5 elites; O5 sube plzombie e igniter y cierra con 2 coraceros y la caballeria.
  - Modo *death*: la 1 es comun y arquero, la 2 mete lanza y *wc*, la 3 mete plzombie y pala, la 4 y la 5 suben la elite, y la 6 sigue siendo la oleada final de 26 elites.
  - El reparto se hace con una tabla de composicion por oleada (`NORMAL_INFANTRY_MIX`, `NORMAL_SPECIALIST_MIX`, `DEATH_INFANTRY_MIX`, `DEATH_SPECIALIST_MIX`) que se escala con el numero de jugadores sin que se pierda ni un zombi del total.
- **Descanso entre oleadas de 30 s a 20 s** (`WAVE_REST_TICKS`), con la cuenta atras ajustada a `[20, 10, 5, 4, 3, 2, 1]` y los textos "Proxima oleada en 20 s" en los 5 idiomas.
- **`doMobSpawning` por dimension**: el gamerule se desactiva y se restaura **siempre en la dimension donde ocurre el asedio** (`Dimension.runCommand`). Antes se restauraba en la dimension del jugador que anunciaba o del primero de la lista: si alguien cruzaba de dimension a mitad de asedio, esa dimension se quedaba **para siempre** sin spawns.
- **El botin se reparte entre los participantes**: cuenta como participante quien inicio el asedio y quien golpeo a un zombi de la horda (tag `udaw_raid_zombie`, directamente o con un proyectil). Cada uno recibe el botin completo (hierro, manzanas doradas, diamantes, XP, toterms) y la reparacion de su armadura; el bonus de supervivencia ("inmortal"/"guerra") y el "alma" del modo *death* son para los que no cayeron.

### Infeccion: los debuffs escalan de verdad
- La infeccion se divide en **7 tramos** con efectos cada vez mas duros, en vez de los 5 anteriores (donde los tramos 41-60 y 61-80 eran exactamente lo mismo y la nausea de 81 duraba 5 s):
  - 0-20 limpio; 21-40 lentitud I; 41-60 lentitud I + debilidad I; 61-80 lentitud II + debilidad I + fatiga minera I; 81-90 lentitud II + debilidad II + fatiga minera I + hambre II + nausea permanente; 91-99 lentitud III + debilidad II + fatiga minera II + hambre III + nausea + ceguera; 100 todo lo anterior + wither.
- **La infeccion nunca es una muerte**: los efectos se recalculan en cada cambio de valor, asi que al curarse (comida) el jugador se queda solo con los efectos de su nivel actual. El wither del tramo 100 es el unico con dano y se corta comiendo.
- **Aviso sonoro al cambiar de tramo** (un solo sonido, sin mensajes en el chat) para que se note que el cuerpo ha cambiado.

### Infeccion: ahora siempre pega, y sube sola
- **Todos los zombis infectan el 100 % de las veces**: antes cada golpe tenia un 50 % de probabilidad de contagiar, asi que la mitad de los golpes no contaba.
- **Cada golpe vale distinto segun el zombi**: +1 el comun, el minero, el *wc*, el de la pala, el igniter, el fisher, el boarder, el zombi TNT y el zombi de vanilla; +2 el arquero, el de lanza, el de plaga, el pillager, el vindicador y el evocador; +3 el **coracero**. Un zombi desconocido da +1.
- **Ya no se "pierden" los proyectiles del pack**: antes solo se resolvia el dueño del proyectil si era `minecraft:arrow` o `minecraft:snowball`, asi que el disparo del coracero (`udaw:bullet`), la botella de aceite del igniter (`udaw:oil_bottle_v2`) y el anzuelo del fisher (`udaw:fish_hook`) **no infectaban**. Ahora se resuelve cualquier proyectil, sea del pack o de vanilla, y tambien las explosiones (el zombi TNT).
- **La infeccion sube sola con el tiempo**: +1 cada 60 s de base; de noche y en el Nether, +1 cada 30 s; y con un zombi a 12 bloques o menos, +1 cada 20 s (gana siempre el ritmo mas rapido). Solo en supervivencia y aventura, y sin mandar ningun mensaje: el overlay y el sonido de tramo siguen siendo la unica señal.
- **Catalogo unico de zombis** en `scripts/globalVar/zombies.js` (los 15 del pack + los dos de vanilla), compartido por la infeccion y la horda. Los hostiles que no son zombis (pillager, witch, skeleton, vex, ravager...) no infectan.

### Mente colectiva de la horda
- Nuevo script `scripts/horde.js`: los zombis ya no actuian como un enjambre de sonámbulos, sino como una manada con dos niveles de coordinacion.
- **El grito (onda expansiva)**: cuando un zombi golpea a un jugador, o un jugador golpea a un zombi, se enciende una alerta que se expande **8 bloques cada 0,5 s hasta 32 bloques** (2 s en total). Cada zombi que la onda alcanza hereda ese objetivo: la manada entera se gira a la vez, en vez de activarse zombi a zombi.
- **El foco (director)**: cada 0,5 s el script comprueba que zombis hay a menos de 40 bloques de cada jugador. El jugador **mas amenazado** (el que mas zombis tiene encima) es el foco, y los zombis sin blanco --o los que estaban acosando a un aldeano-- se reconvergen hacia el. La horda deja de repartirse entre varios objetivos.
- **Capa de motor en los 15 zombis** (`reselect_targets: false` + `minecraft:behavior.hurt_by_target`): antes cada zombi reevaluaba su blanco cada instante dentro de un radio de 120 bloques y se le olvidaba al instante; ahora el objetivo se mantiene y, ademas, el zombi entra en venganza contra quien le golpeo.
- **Coste controlado**: consultas siempre espaciales (`location` + `maxDistance`), nunca globales; un tope de **32 escrituras de objetivo por tick** compartidas entre la onda y el director; y el director duerme si no hay zombis cerca de ningun jugador. Con 100 zombis la horda se reordena sin congelar ningun frame.

### Rendimiento y correcciones
- **`corpse.js`**: el reescaneo de cadaveres ya no recorre **toda la dimension cada 5 ticks por cada tipo de cadaver** (en una oleada de 15 zombis eso eran hasta 30 barridos completos por segundo). Ahora es una busqueda espacial de radio 4 alrededor de cada muerte pendiente, y cada 10 ticks.
- **`corpse.js`**: la direccion del empujon (`udaw:corpse_dir`) se escribe **una sola vez** en vez de en cada tick, y el giro se lleva en el estado del cadaver (no hace falta leer la orientacion del motor cada tick).
- **`corpse.js`**: **arreglado el cadaver de reserva**: se pasaba `death.location`, que no existe (la muerte guarda la posicion en `x`/`y`/`z`), asi que el cadaver de respaldo nunca se creaba si el motor no aplicaba la transformacion. Ahora se construye la posicion correctamente y el cadaver sale con su impulso.
- **`squad.js`**: el mundo entero se escaneaba **3 veces por segundo** en busca de squads. Ahora la busqueda es espacial alrededor de cada jugador (96 bloques) y solo queda un barrido global de seguridad cada 10 s. Sin jugadores cerca, el sistema no hace nada.
- **`GameMode` en mayusculas**: `siege.js` y `abordador.js` usaban `GameMode.creative` / `GameMode.spectator` (minusculas), que en la API 2.x no existen: el filtro de modo de juego fallaba y los jugadores en creative o espectador no se filtraban bien. Corregido a `GameMode.Creative` / `GameMode.Spectator`.

### Mantenimiento
- Versión de los manifiestos actualizada a `4.6.0` (Behavior Pack y Resource Pack).
- **Corrección del cadaver congelado**: el impulso de la muerte se aplicaba al corpse, pero su velocidad no se guardaba en el estado del bucle, así que el script frenaba el cadáver en el primer tick (`clearVelocity()`), que además borraba la velocidad vertical: el corpse se quedaba clavado en el sitio y no caía por gravedad. Ahora la velocidad de la muerte se guarda y el frenado solo afecta a la componente horizontal.
- El cadaver recibe `minecraft:movement` (0.1) para que el motor le aplique rozamiento al suelo, igual que a los cubos: al empujarlo se frena solo.
- Nuevo diagnóstico en el content log: tres muestras de velocidad por cadaver (`tick`, `vel`, `vy`, `alt`).
- El reescaneo de cadáveres ya no recorre los 15 tipos de corpse en cada pasada: solo busca los tipos que hay en muertes pendientes.

## [4.5.0] - 2026-12-12

### Localización completa
- Nuevo helper de traducciones `scripts/i18n.js` (`t`, `tr`, `raw`) que enruta **todo** el texto en juego a las claves del Resource Pack.
- Todos los textos visibles de los scripts han dejado de estar escritos a mano: raids, cañones, barcos, jinete sin cabeza, espantapájaros, armas, infección, cuerno de batalla y caracol.
- Se han añadido 5 idiomas completos en `texts/` del Resource Pack: `en_US`, `es_ES`, `es_MX`, `pt_BR` y `pt_PT`.
  - `es_ES` es la traducción base; `es_MX`, `pt_BR` y `pt_PT` son adaptaciones regionales, no copias.
  - Los 5 ficheros `.lang` mantienen el mismo conjunto de claves (Bedrock no hace *fallback* a `en_US`).
- Los placeholders usan la sintaxis nativa de Bedrock (`%1$s`, `%2$s`) en lugar de la de Java (`%%1%%`).
- Nuevo validador `tools/validate-translations.mjs`: comprueba claves usadas sin traducir, paridad de claves entre idiomas, paridad de placeholders, duplicados y coherencia de `languages.json`.

### Correcciones
- **Carga del pack**: `scripts/entities/headless_rider.js` importaba un símbolo inexistente desde `i18n.js`, lo que abortaba el grafo de módulos y dejaba sin ejecutar el sistema de raids, el espantapájaros, los barcos y el caracol.
- **Carga del pack**: `scripts/raid_zombies.js` se suscribía a `world.afterEvents.scriptEventReceive`, pero ese evento vive en `system.afterEvents`. El `TypeError` al suscribirse abortaba el plugin principal entero y, con él, **todos** los módulos importados después: el caracol nunca registraba su componente de bloque (`Component 'udaw:snail_block' was not registered in script but used on a block`).
- **Robustez**: todas las suscripciones de eventos de nivel superior del pack están ahora protegidas con `try/catch`, de modo que un fallo puntual al suscribir no pueda volver a desactivar sistemas ajenos en silencio.
- **Cañón de mano (modo aceite)**: la recarga ya no se queda sin sonido. El estado de recarga pasa a indexarse por jugador **y** sonido, de modo que el modo normal y el de aceite no se bloquean entre sí, y el modo aceite usa su propio sonido (`reload4`).
- **Caracol**: el diálogo (15 frases de historia, humor y referencias) ahora aparece al **interactuar con el bloque** colocado, no al usar el item que lo coloca. El nombre del item también está localizado.
  - El diálogo se dispara tanto por el componente de bloque (`onPlayerInteract`) como por `world.beforeEvents.playerInteractWithBlock`, de forma que funciona con cualquier item en la mano y no depende de un único mecanismo.
  - El repertorio crece de 15 a **40 líneas** en 5 categorías: `lore` (historia del mundo), `humor`, `ref` (referencias a otros addons), `tips` (consejos de supervivencia) y `self` (el caracol hablando de sí mismo).
- **Entidades**: se corrigen los esquemas JSON inválidos en `zombie_boarder`, `ship_deck`, `fish_link`, `cannon`, `spawner` y `pillager_crew`.
  - `fish_link`: `minecraft:pushable_by_entity` no admite `min_distance`/`max_distance`; se usan los booleanos `is_pushable`, `pushable_by_player` y `pushable_by_entity`.
- **Recetas**: se corrige el bloque `unlock` mal formado en 8 recetas (armaduras de cobre, hierro y diamante, placa pesada y fragmento de placa).
- **Sonidos**: se consolida la definición de sonidos en `sounds/sound_definitions.json` y `sounds/entity_sounds.json`, y se elimina el `sounds.json` obsoleto de la raíz que mezclaba dos formatos incompatibles.

### Mantenimiento
- `entities/TEST/` (scripts de referencia sin uso) se traslada a `tools/reference/TEST/` para que Minecraft no los interprete como entidades.
- Versión de los manifiestos actualizada a `4.5.0` (Behavior Pack y Resource Pack).

[4.6.0]: https://github.com/Clubex102/Undead-Awakening-BP/releases/tag/v4.6.0
[4.5.0]: https://github.com/Clubex102/Undead-Awakening-BP/releases/tag/v4.5.0
