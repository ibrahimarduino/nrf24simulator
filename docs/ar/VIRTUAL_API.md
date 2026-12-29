# الواجهة البرمجية الافتراضية

[English](../VIRTUAL_API.md) | العربية

```javascript
function setup(radio) {
  radio.begin();
  radio.setChannel(76);
  radio.setDataRate("1Mbps");
  radio.openWritingPipe("NODE2");   // اسم عقدة أو عنوان ست عشري
}

function loop(radio) {
  radio.write({ temperature: 25, humidity: 60 });
  delay(1000);
}
```

## radio

| الدالة | الوصف |
|---|---|
| `begin()` `isChipConnected()` | تعيدان `true` |
| `setChannel(0-125)` `getChannel()` | القناة |
| `setDataRate("250kbps"\|"1Mbps"\|"2Mbps")` | السرعة |
| `setPALevel("MIN"\|"LOW"\|"HIGH"\|"MAX")` | ‏-18 أو -12 أو -6 أو 0 dBm |
| `setAutoAck(bool)` `setRetries(delay, count)` | ‏ARD = ‏(delay+1)×250 µs |
| `setPayloadSize(1-32)` `setCRCLength(0\|8\|16)` `setAddressWidth(3-5)` | |
| `enableDynamicPayloads()` `disableDynamicPayloads()` `enableAckPayload()` | |
| `openWritingPipe(address)` | عنوان الإرسال |
| `openReadingPipe(pipe, address)` `closeReadingPipe(pipe)` | |
| `startListening()` `stopListening()` | |
| `write(data, noAck?)` | نص أو كائن (JSON) أو مصفوفة بايتات، من 1 إلى 32 بايت |
| `lastWriteOk()` | نتيجة آخر كتابة: `true` أو `false` أو `null` |
| `available()` `availablePipe()` `read()` `readBytes()` | القراءة من FIFO |
| `writeAckPayload(pipe, data)` | حتى 3 حمولات لكل أنبوب |
| `powerDown()` `powerUp()` | |

عامة: `delay(ms)`، `millis()`، `Serial.println()`، `console.log()`، `sensors.read(key?)` للحساسات الموصولة، `actuator.write(value)`، `node.id`، `node.name`.

## الاختلافات عن مكتبة RF24

1. **`write()` لا تعيد نتيجة الإرسال.** تعيد `true` عند قبول الأمر. ما يليها من أوامر ينتظر اكتمالها، لكن النتيجة تُقرأ من `lastWriteOk()` في الاستدعاء التالي.
2. **الأوامر تُنفذ بعد انتهاء الدالة.** يجمع كل استدعاء لـ `loop()` الأوامر، ثم تُنفذ بالترتيب في زمن المحاكاة. لذلك لا تتغير `millis()` داخل الاستدعاء الواحد، ولا تظهر الرسائل الواصلة أثناء `delay()` إلا في الاستدعاء التالي.
3. **`read()` تعيد القيمة مباشرة** (كائناً أو نصاً أو بايتات) بدلاً من ملء ذاكرة.
4. **الحمولة الأطول من 32 بايت خطأ**، بينما تقتطعها RF24 بصمت.
5. **القيم غير الصالحة توقف الكود** برسالة واضحة بدلاً من تقريبها.
6. **`write()` أثناء الاستماع خطأ.** استدعِ `stopListening()` أولاً.
7. إذا لم يستدعِ `loop()` الدالة `delay()` فهناك فاصل بين الاستدعاءات (100 ms افتراضياً، ويمكن تغييره).
8. لا توجد `writeFast` و`startWrite` و`txStandBy` و`testCarrier` ومقاطعات IRQ.
9. الحالة الأولية للعنوان والقناة تأتي من إعدادات العقدة في الواجهة.

## الحدود

لكل عقدة مفسر مستقل: 8 MB ذاكرة، و256 KB مكدس، و500 أمر لكل استدعاء، وحد لعدد التعليمات (نحو مليوني دورة بسيطة). عند التجاوز يتوقف كود العقدة وتظهر الرسالة في المراقب التسلسلي. `Math.random()` و`Date.now()` يتبعان بذرة المحاكاة وزمنها.
