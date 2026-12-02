Видео-питч проекта.

Ожидаемый файл:
- pitch.mp4 — 30–60 секунд, H.264 + AAC, 16:9 (1280×720 или 1920×1080), до 10–15 МБ.

Постер: assets/images/pitch-poster.jpg (16:9).

Как сжать (ffmpeg):
  ffmpeg -i исходник.mov -vf "scale=1280:-2" -c:v libx264 -pix_fmt yuv420p \
         -crf 26 -preset slow -c:a aac -b:a 96k -movflags +faststart pitch.mp4

Подпись «Заглушка» исчезает автоматически, когда файл появляется:
common.js проверяет наличие pitch.mp4 лёгким HEAD-запросом.
