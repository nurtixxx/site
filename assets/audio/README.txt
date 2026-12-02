Фоновая музыка.

Ожидаемый файл:
- bg.mp3 — спокойный инструментал без вокала, 1–3 минуты, 128 кбит/с, до 3 МБ.
  Музыка зацикливается (loop), автозапуска нет — только по кнопке.

Где взять бесплатно и легально:
- Pixabay Music      https://pixabay.com/music/
- Mixkit             https://mixkit.co/free-stock-music/
- Free Music Archive https://freemusicarchive.org/
Берите лицензии CC0 / «free for commercial use» и сохраняйте ссылку на источник
для раздела «О проекте».

Как сжать (ffmpeg):
  ffmpeg -i исходник.wav -c:a libmp3lame -b:a 128k -ar 44100 bg.mp3

Пока файла нет, панель музыки пишет «Нет файла» и не ломает страницу.
