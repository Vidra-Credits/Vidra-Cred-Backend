# VidraCred

Proyecto de cuenta corriente comercial. Aplicación publicada: [vidracred.vercel.app](https://vidracred.vercel.app/).

## Iniciar

Con Docker Desktop en ejecución, desde esta carpeta:

```powershell
# Solo si .env no existe:
Copy-Item .env.example .env
docker compose up -d --build
```

Abra **http://localhost:3000**. También puede usar `scripts/start.ps1`.

## Demostración con datos ficticios

Inicie el proyecto de defensa desde `vidracred` con su propio volumen y puertos.

```powershell
$env:APP_PORT = "3001"
$env:DB_PORT = "55433"
$env:SEED_DEMO = "1"
docker compose -p vidracred-defensa up -d --build
```

Abra **http://localhost:3001**. Use perfiles de navegador diferentes para Cliente y Tienda, o una ventana normal y una privada. Para Sistema puede reutilizar la ventana de Tienda después de cerrar su sesión.

| Rol | Correo de demostración |
| --- | --- |
| Sistema | sistema@vidracred.local |
| Tienda | tienda@vidracred.local |
| Cliente | cliente@vidracred.local |
| Otra tienda | aurora@vidracred.local |

La contraseña inicial de las cuentas ficticias es `Vidra2026!`. Se puede configurar `DEMO_PASSWORD` antes de la primera carga.

1. Cliente. En el catálogo, cotice **Frascos de vidrio de 20 ml** a dos meses. Elija **Quincenal** para cuatro cuotas o **Mensual** para dos, seleccione la gracia de la primera cuota y envíe la solicitud.
2. Tienda. En **Solicitudes**, revise la cotización. Apruebe la propuesta original o use **Cambiar gracia**, revise el recálculo y pulse **Enviar contrapropuesta**. El cliente verá un aviso en **Mis solicitudes**, donde puede comparar ambas cotizaciones y aceptar o rechazar la contrapropuesta. Al aceptar se emite el crédito con ese cronograma.
3. Tienda. En **Créditos**, abra el caso histórico de cosmética (`VC-000002`). Con la última cuota pendiente, use el **15/10/2026** como fecha de pago del ejemplo. Todas sus cuotas que amortizan son de **S/ 718.22**; la mora de 10 días es **S/ 6.01** y el total es **S/ 724.23**. Muestre el pago recibido y el corte mensual.
4. Sistema. Abra los catálogos de **Vidra Envases Demo** y **Bodega Aurora Demo**. Entre al **Simulador** desde la cabecera e ingrese el monto, las TEA y el calendario. Cuando aparezca el cronograma, edite las cuotas y use el botón **ƒ** para ver las fórmulas.

Para una instalación vacía, use `SEED_DEMO=0` y configure `DEMO_PASSWORD` para el primer acceso de Sistema.

## Funcionamiento

El catálogo y la pantalla de nueva venta ofrecen frecuencia quincenal y mensual. La opción inicial es quincenal, con dos cuotas por mes y TEQ de 15 días. La opción mensual calcula una cuota por mes con TEM de 30 días. Las solicitudes y los contratos conservan su frecuencia pactada. El cronograma empieza con el monto financiado y el interés corre desde el primer periodo. Las cuotas que amortizan son iguales y el céntimo de redondeo se ajusta en el interés de la última. La tienda gestiona las condiciones de la compra con TEA y TEA moratoria, aprueba las solicitudes y registra el cobro de la primera cuota pendiente desde su vencimiento. La huella de la cotización impide aprobar una solicitud con condiciones distintas. El simulador calcula en soles y admite escenarios fuera de los límites de crédito de la tienda. Cada cuota muestra sus fórmulas.

## Comprobar

Las pruebas se ejecutan fuera de Docker y necesitan Node.js 22 o superior y el archivo `.env`:

```powershell
npm ci
npm run verify
npm run test:views
$env:TEST_ORIGIN = "http://localhost:3001"
npm run test:http
```

Ejecute HTTP contra una instancia de prueba. El conjunto de integración crea su propia base temporal en el PostgreSQL configurado. Para apuntar el resto de pruebas a la demostración, configure `DATABASE_URL` con su puerto antes de ejecutarlas.

Los CSV y JSON de [casos](docs) se regeneran con `npx tsx scripts/export-monthly-cases.ts` y `npx tsx --env-file=.env scripts/export-cases.ts`. Ejecute la exportación histórica sobre la base ficticia.

## Datos y respaldos

PostgreSQL conserva los datos en el volumen de Docker. `docker compose stop` detiene el proyecto sin borrarlos. Los scripts `backup.ps1` y `restore.ps1` permiten respaldar y recuperar la base; los respaldos se guardan en `backups`.
