# Sky Logic

Sky Logic es una plataforma para gestionar operaciones agrícolas realizadas
con drones. Centraliza la información de la flota, las fincas y el personal
operativo para facilitar la coordinación y el seguimiento de las actividades.

Desde la plataforma se pueden administrar drones, baterías y otros activos;
registrar operaciones y vuelos; gestionar pilotos y fincas; planificar y
documentar mantenimientos; y controlar inventario y repuestos.

También ofrece reportes para consultar la actividad y herramientas para revisar
el historial de los activos y las operaciones, y administrar el acceso del
equipo según sus permisos.

## Importar operaciones desde Excel

En **Operaciones**, usa **Importar Excel** para cargar un libro `.xlsx`; este
reemplaza el formulario manual de creación de operaciones. La
primera hoja debe incluir las columnas `Flight time` y `Location`; los demás
campos del formato de vuelos son opcionales. Se omiten filas sin fecha/hora o
ubicación válidas y se muestran antes de confirmar.

Cada fila se conserva como tramo. Las filas con la misma ubicación y fecha se
agrupan en una operación; área y cantidad se totalizan para la operación, y sus
valores originales permanecen en cada tramo. El área fumigada se conserva en
Mu; cuando una finca no tiene área total registrada, se asigna el área fumigada
convertida a hectáreas (15 Mu = 1 ha). Un área total ya registrada no se
reemplaza. Los nombres de dron FOXTROT y ASA T70 se asocian a SKY-TWO y
SKY-ONE; otros nombres requieren seleccionar el dron antes de importar.

Las fincas, pilotos y baterías que no existan se registran durante la
importación. Las operaciones muestran las medidas de cada tramo, las horas de
vuelo acumuladas por batería y una alerta cuando el último nivel de batería
registrado sea menor al 20%. El mismo archivo no se puede importar dos veces.
Si eliminaste las operaciones de un archivo y quieres importarlo otra vez,
cárgalo de nuevo y libera su registro cuando la aplicación lo detecte como
duplicado; confirma solo si sus operaciones anteriores ya no existen.

El reporte **Fumigaciones** calcula área, cantidad aplicada, uso por Mu,
velocidad, altura, espaciamiento entre hileras y estadísticas de batería a
partir de los tramos importados. Los campos Dosis promedio, Temperatura,
Humedad y KP se retiraron del registro y del reporte porque no vienen en el
archivo de vuelos.
