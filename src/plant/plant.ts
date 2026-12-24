/**
 * La planta de ejemplo: acondiciona gas y es ficticia. Los intervalos, los límites y los repuestos son
 * los que se podrían encontrar en una de verdad, pero no salen de ninguna en particular.
 */
import type { Trade } from '../shared/order.ts';

export type Language = 'es' | 'en';
type Text = Record<Language, string>;
const t = (es: string, en: string): Text => ({ es, en });

export const SETTINGS = {
    plant: t('Planta Norte', 'North Plant'),
    lock: t('Cortá la energía y poné tu candado y tu tarjeta', 'Shut off the energy and put on your lock and tag'),
    unlock: t('Sacá tu candado y avisá a operación', 'Remove your lock and tell operations'),
    review: t('Revisar', 'Check'),
    fix: t('Encontrá la causa y corregila', 'Find the cause and fix it'),
};

export const PEOPLE: { name: string; role: 'chief' | 'technician'; trade: Trade | null }[] = [
    { name: 'Laura Paz', role: 'chief', trade: null },
    { name: 'Ramiro Soto', role: 'technician', trade: 'mechanical' },
    { name: 'Julián Mora', role: 'technician', trade: 'mechanical' },
    { name: 'Nadia Vega', role: 'technician', trade: 'electrical' },
    { name: 'Tomás Ruiz', role: 'technician', trade: 'instruments' },
];

export const PARTS = {
    oil: { code: 'ACE-40', name: t('Aceite para motor a gas', 'Gas engine oil'), unit: 'L', minimum: 400, lead: 5 },
    oilFilter: { code: 'FIL-ACE', name: t('Filtro de aceite', 'Oil filter'), unit: '', minimum: 8, lead: 5 },
    airFilter: { code: 'FIL-AIR', name: t('Filtro de aire', 'Air filter'), unit: '', minimum: 6, lead: 4 },
    separator: { code: 'FIL-SEP', name: t('Elemento separador de aceite', 'Oil separator element'), unit: '', minimum: 2, lead: 10 },
    plug: { code: 'ENC-BUJ', name: t('Bujía industrial', 'Industrial spark plug'), unit: '', minimum: 24, lead: 8 },
    valves: { code: 'COM-VAL', name: t('Juego de válvulas de compresor', 'Compressor valve set'), unit: '', minimum: 2, lead: 15 },
    packing: { code: 'COM-EMP', name: t('Empaquetadura de vástago', 'Rod packing'), unit: '', minimum: 2, lead: 15 },
    headGasket: { code: 'COM-JUN', name: t('Junta de tapa de cilindros', 'Cylinder head gasket'), unit: '', minimum: 1, lead: 14 },
    bearing: { code: 'ROD-001', name: t('Rodamiento', 'Bearing'), unit: '', minimum: 4, lead: 7 },
    seal: { code: 'BOM-SEL', name: t('Sello mecánico', 'Mechanical seal'), unit: '', minimum: 2, lead: 20 },
    grease: { code: 'LUB-GRA', name: t('Cartucho de grasa', 'Grease cartridge'), unit: '', minimum: 10, lead: 3 },
    belt: { code: 'TRA-COR', name: t('Correa en V', 'V-belt'), unit: '', minimum: 8, lead: 4 },
    plateGasket: { code: 'INT-JUN', name: t('Juego de juntas de placas', 'Plate gasket set'), unit: '', minimum: 1, lead: 18 },
    battery: { code: 'ELE-BAT', name: t('Batería de arranque', 'Starting battery'), unit: '', minimum: 2, lead: 3 },
    thermocouple: { code: 'INS-TCK', name: t('Termocupla tipo K', 'Type K thermocouple'), unit: '', minimum: 3, lead: 6 },
    transmitter: { code: 'INS-NIV', name: t('Transmisor de nivel', 'Level transmitter'), unit: '', minimum: 1, lead: 25 },
};
type PartKey = keyof typeof PARTS;
type Uses = Partial<Record<PartKey, number>>;

/** Nombres y códigos de ISO 14224, tabla de modos de falla. */
export const FAILURE_MODES: Record<string, Text> = {
    AIR: t('Un instrumento marca mal', 'Abnormal instrument reading'),
    BRD: t('Rotura', 'Breakdown'),
    ELP: t('Pierde producto', 'External leakage, process medium'),
    ELU: t('Pierde un fluido auxiliar', 'External leakage, utility medium'),
    FTS: t('No arranca', 'Failure to start on demand'),
    LOO: t('Bajo rendimiento', 'Low output'),
    OHE: t('Recalentamiento', 'Overheating'),
    PDE: t('Medición fuera de rango', 'Parameter deviation'),
    PLU: t('Taponamiento', 'Plugged'),
    UST: t('Se para solo', 'Spurious stop'),
    VIB: t('Vibración', 'Vibration'),
};

export interface Task { text: Text; unit?: string; low?: number; high?: number }
interface Plan { title: Text; trade: Trade; hours?: number; days?: number; minutes: number; stop: boolean; tasks: Task[]; uses?: Uses }
interface Repair { failure: string; title: Text; trade: Trade; minutes: number; tasks: Task[]; uses?: Uses; weight?: number }
interface Kind { mtbf: number; plans: Plan[]; repairs: Repair[] }

const battery: Task = { text: t('Tensión de las baterías', 'Battery voltage'), unit: 'V', low: 24.5, high: 28.5 };

export const KINDS: Record<string, Kind> = {
    'gas-compressor': {
        mtbf: 1600,
        plans: [
            { title: t('Cambio de aceite y filtros', 'Oil and filter change'), trade: 'mechanical', hours: 1000, minutes: 240, stop: true, uses: { oil: 150, oilFilter: 2 },
              tasks: [{ text: t('Tomá una muestra de aceite para analizar', 'Take an oil sample for analysis') }, { text: t('Drená el aceite y cambiá los filtros', 'Drain the oil and replace the filters') }, { text: t('Cargá aceite nuevo hasta la marca', 'Fill with new oil up to the mark') }] },
            { title: t('Bujías y encendido', 'Spark plugs and ignition'), trade: 'electrical', hours: 2000, minutes: 180, stop: true, uses: { plug: 12 },
              tasks: [{ text: t('Cambiá las bujías', 'Replace the spark plugs') }, { text: t('Revisá cables y bobinas', 'Check leads and coils') }] },
            { title: t('Válvulas y empaquetadura', 'Valves and packing'), trade: 'mechanical', hours: 4000, minutes: 420, stop: true, uses: { valves: 1, packing: 1 },
              tasks: [{ text: t('Cambiá el juego de válvulas', 'Replace the valve set') }, { text: t('Desgaste del vástago', 'Rod wear'), unit: 'mm', high: 0.25 }, { text: t('Cambiá la empaquetadura', 'Replace the packing') }] },
            { title: t('Aceite y pérdidas', 'Oil level and leaks'), trade: 'mechanical', days: 14, minutes: 60, stop: false,
              tasks: [{ text: t('Completá el nivel de aceite', 'Top up the oil') }, { text: t('Buscá pérdidas de gas con espuma', 'Check for gas leaks with foam') }], uses: { oil: 5 } },
            { title: t('Control de vibración', 'Vibration check'), trade: 'instruments', days: 7, minutes: 60, stop: false,
              tasks: [{ text: t('Vibración del cigüeñal', 'Crankcase vibration'), unit: 'mm/s', high: 7.1 }, { text: t('Temperatura de cojinetes', 'Bearing temperature'), unit: '°C', high: 90 }] },
        ],
        repairs: [
            { failure: 'UST', title: t('Se para solo: falla el encendido', 'Trips on its own: ignition fault'), trade: 'electrical', minutes: 150, uses: { plug: 4 }, weight: 4,
              tasks: [{ text: t('Probá bobinas y cables', 'Test the coils and leads') }, { text: t('Cambiá las cuatro bujías gastadas', 'Replace the four worn spark plugs') }] },
            { failure: 'ELP', title: t('Pierde gas por la empaquetadura', 'Gas leak at the rod packing'), trade: 'mechanical', minutes: 300, uses: { packing: 1 }, weight: 2,
              tasks: [{ text: t('Despresurizá y abrí la caja de empaquetadura', 'Depressurize and open the packing case') }, { text: t('Desgaste del vástago', 'Rod wear'), unit: 'mm', high: 0.25 }, { text: t('Cambiá la empaquetadura', 'Replace the packing') }] },
            { failure: 'OHE', title: t('Recalienta un cilindro', 'Cylinder running hot'), trade: 'mechanical', minutes: 420, uses: { valves: 1 }, weight: 2,
              tasks: [{ text: t('Sacá las válvulas y buscá la que está rota', 'Pull the valves and find the broken one') }, { text: t('Cambiá el juego de válvulas', 'Replace the valve set') }] },
            { failure: 'VIB', title: t('Vibración alta en el cigüeñal', 'High crankshaft vibration'), trade: 'mechanical', minutes: 360, uses: { bearing: 2 }, weight: 2,
              tasks: [{ text: t('Cambiá los rodamientos gastados', 'Replace the worn bearings') }, { text: t('Desalineación del acople', 'Coupling misalignment'), unit: 'mm', high: 0.05 }] },
            { failure: 'BRD', title: t('Se quemó la junta de tapa', 'Blown head gasket'), trade: 'mechanical', minutes: 900, uses: { headGasket: 1 }, weight: 1,
              tasks: [{ text: t('Sacá la tapa y limpiá las caras', 'Remove the head and clean both faces') }, { text: t('Deformación de la tapa', 'Head distortion'), unit: 'mm', high: 0.1 }, { text: t('Poné la junta nueva y ajustá en cruz', 'Fit the new gasket and torque it crosswise') }] },
        ],
    },
    pump: {
        mtbf: 6000,
        plans: [
            { title: t('Lubricación y alineación', 'Lubrication and alignment'), trade: 'mechanical', hours: 2000, minutes: 120, stop: true, uses: { grease: 2 },
              tasks: [{ text: t('Engrasá los rodamientos', 'Grease the bearings') }, { text: t('Desalineación del acople', 'Coupling misalignment'), unit: 'mm', high: 0.05 }] },
            { title: t('Cambio del sello mecánico', 'Mechanical seal replacement'), trade: 'mechanical', hours: 8000, minutes: 240, stop: true, uses: { seal: 1, bearing: 2 },
              tasks: [{ text: t('Cambiá el sello y los rodamientos', 'Replace the seal and the bearings') }, { text: t('Probá que no pierda a presión de trabajo', 'Check for leaks at working pressure') }] },
            { title: t('Control de vibración', 'Vibration check'), trade: 'instruments', days: 14, minutes: 40, stop: false,
              tasks: [{ text: t('Vibración del lado del acople', 'Drive-end vibration'), unit: 'mm/s', high: 4.5 }] },
        ],
        repairs: [
            { failure: 'ELP', title: t('Pierde por el sello', 'Seal leak'), trade: 'mechanical', minutes: 240, uses: { seal: 1 }, weight: 3,
              tasks: [{ text: t('Desarmá y cambiá el sello', 'Take it apart and replace the seal') }, { text: t('Desalineación del acople', 'Coupling misalignment'), unit: 'mm', high: 0.05 }] },
            { failure: 'VIB', title: t('Vibración alta', 'High vibration'), trade: 'mechanical', minutes: 200, uses: { bearing: 2 }, weight: 2,
              tasks: [{ text: t('Cambiá los rodamientos', 'Replace the bearings') }, { text: t('Desalineación del acople', 'Coupling misalignment'), unit: 'mm', high: 0.05 }] },
            { failure: 'LOO', title: t('No llega al caudal', 'Low flow'), trade: 'mechanical', minutes: 150, weight: 1,
              tasks: [{ text: t('Limpiá el filtro de aspiración', 'Clean the suction strainer') }, { text: t('Revisá el desgaste del impulsor', 'Check the impeller for wear') }] },
            { failure: 'FTS', title: t('No arranca', "Won't start"), trade: 'electrical', minutes: 120, weight: 1,
              tasks: [{ text: t('Revisá fusibles, contactor y protección', 'Check fuses, contactor and overload relay') }, { text: t('Aislación del motor', 'Motor insulation'), unit: 'MΩ', low: 5 }] },
        ],
    },
    'air-cooler': {
        mtbf: 5000,
        plans: [
            { title: t('Correas y limpieza', 'Belts and cleaning'), trade: 'mechanical', days: 90, minutes: 180, stop: true, uses: { belt: 4 },
              tasks: [{ text: t('Cambiá las correas', 'Replace the belts') }, { text: t('Lavá los tubos aletados', 'Wash the finned tubes') }] },
            { title: t('Control de vibración', 'Vibration check'), trade: 'instruments', days: 14, minutes: 45, stop: false,
              tasks: [{ text: t('Vibración de los ventiladores', 'Fan vibration'), unit: 'mm/s', high: 6.3 }] },
        ],
        repairs: [
            { failure: 'BRD', title: t('Se cortó una correa', 'Broken belt'), trade: 'mechanical', minutes: 90, uses: { belt: 4 }, weight: 3,
              tasks: [{ text: t('Cambiá el juego completo de correas', 'Replace the full set of belts') }, { text: t('Alineá las poleas', 'Align the pulleys') }] },
            { failure: 'VIB', title: t('Ventilador desbalanceado', 'Unbalanced fan'), trade: 'mechanical', minutes: 240, uses: { bearing: 1 }, weight: 1,
              tasks: [{ text: t('Cambiá el rodamiento', 'Replace the bearing') }, { text: t('Balanceá las palas', 'Balance the blades') }] },
        ],
    },
    'plate-exchanger': {
        mtbf: 14_000,
        plans: [
            { title: t('Limpieza de placas', 'Plate cleaning'), trade: 'mechanical', days: 180, minutes: 420, stop: true, uses: { plateGasket: 1 },
              tasks: [{ text: t('Abrí el equipo y lavá las placas', 'Open the unit and wash the plates') }, { text: t('Cambiá las juntas', 'Replace the gaskets') }] },
            { title: t('Control de ensuciamiento', 'Fouling check'), trade: 'instruments', days: 14, minutes: 45, stop: false,
              tasks: [{ text: t('Caída de presión', 'Pressure drop'), unit: 'bar', high: 0.8 }] },
        ],
        repairs: [
            { failure: 'ELP', title: t('Pierde entre placas', 'Leak between plates'), trade: 'mechanical', minutes: 420, uses: { plateGasket: 1 },
              tasks: [{ text: t('Abrí el equipo y cambiá las juntas', 'Open the unit and replace the gaskets') }, { text: t('Ajustá el paquete a la medida de la chapa', 'Tighten the pack to the size on the nameplate') }] },
            { failure: 'PLU', title: t('Está tapado', 'Plugged'), trade: 'mechanical', minutes: 300,
              tasks: [{ text: t('Abrí el equipo y lavá las placas', 'Open the unit and wash the plates') }, { text: t('Limpiá el filtro de entrada', 'Clean the inlet strainer') }] },
        ],
    },
    heater: {
        mtbf: 6000,
        plans: [
            { title: t('Puesta a punto del quemador', 'Burner tune-up'), trade: 'instruments', days: 90, minutes: 150, stop: true, uses: { thermocouple: 1 },
              tasks: [{ text: t('Limpiá el piloto y cambiá la termocupla', 'Clean the pilot and replace the thermocouple') }, { text: t('Oxígeno en los gases', 'Oxygen in the flue gas'), unit: '%', low: 3, high: 5 }] },
            { title: t('Control de temperatura', 'Temperature check'), trade: 'instruments', days: 14, minutes: 45, stop: false,
              tasks: [{ text: t('Temperatura de la amina a la salida', 'Amine outlet temperature'), unit: '°C', low: 115, high: 124 }] },
        ],
        repairs: [
            { failure: 'UST', title: t('Se apaga el quemador', 'Burner keeps going out'), trade: 'instruments', minutes: 120, uses: { thermocouple: 1 }, weight: 2,
              tasks: [{ text: t('Limpiá el piloto', 'Clean the pilot') }, { text: t('Cambiá la termocupla', 'Replace the thermocouple') }] },
            { failure: 'PDE', title: t('No mantiene la temperatura', "Won't hold temperature"), trade: 'instruments', minutes: 180,
              tasks: [{ text: t('Contrastá el sensor de temperatura', 'Check the temperature sensor against a reference') }, { text: t('Recalibrá la válvula de gas', 'Recalibrate the gas valve') }] },
        ],
    },
    'screw-compressor': {
        mtbf: 5500,
        plans: [
            { title: t('Aceite y separador', 'Oil and separator'), trade: 'mechanical', hours: 2000, minutes: 150, stop: true, uses: { oil: 40, separator: 1 },
              tasks: [{ text: t('Cambiá el aceite', 'Change the oil') }, { text: t('Cambiá el elemento separador', 'Replace the separator element') }] },
            { title: t('Filtro de aire', 'Air filter'), trade: 'mechanical', hours: 1000, minutes: 40, stop: true, uses: { airFilter: 1 },
              tasks: [{ text: t('Cambiá el filtro de aire', 'Replace the air filter') }] },
            { title: t('Purga y nivel de aceite', 'Drain and oil level'), trade: 'mechanical', days: 14, minutes: 30, stop: false,
              tasks: [{ text: t('Purgá el condensado', 'Drain the condensate') }, { text: t('Revisá el nivel de aceite', 'Check the oil level') }] },
        ],
        repairs: [
            { failure: 'OHE', title: t('Descarga demasiado caliente', 'High discharge temperature'), trade: 'mechanical', minutes: 150, uses: { separator: 1 }, weight: 2,
              tasks: [{ text: t('Limpiá el enfriador de aceite', 'Clean the oil cooler') }, { text: t('Cambiá el elemento separador', 'Replace the separator element') }] },
            { failure: 'UST', title: t('Se para por baja presión de aceite', 'Trips on low oil pressure'), trade: 'instruments', minutes: 120,
              tasks: [{ text: t('Buscá pérdidas en la línea de aceite', 'Look for leaks in the oil line') }, { text: t('Contrastá el presostato', 'Check the pressure switch against a gauge') }] },
        ],
    },
    generator: {
        mtbf: 3500,
        plans: [
            { title: t('Cambio de aceite y filtros', 'Oil and filter change'), trade: 'mechanical', hours: 500, minutes: 150, stop: true, uses: { oil: 60, oilFilter: 1, airFilter: 1 },
              tasks: [{ text: t('Drená el aceite y cambiá los filtros', 'Drain the oil and replace the filters') }, { text: t('Cargá aceite nuevo hasta la marca', 'Fill with new oil up to the mark') }] },
            { title: t('Baterías y tablero', 'Batteries and panel'), trade: 'electrical', days: 14, minutes: 90, stop: false,
              tasks: [battery, { text: t('Probá alarmas y disparos', 'Test alarms and trips') }] },
            { title: t('Aislación del generador', 'Generator insulation'), trade: 'electrical', days: 365, minutes: 120, stop: true,
              tasks: [{ text: t('Resistencia de aislación', 'Insulation resistance'), unit: 'MΩ', low: 100 }] },
        ],
        repairs: [
            { failure: 'UST', title: t('Se para por baja frecuencia', 'Trips on underfrequency'), trade: 'electrical', minutes: 180, weight: 2,
              tasks: [{ text: t('Limpiá y ajustá el gobernador', 'Clean and adjust the governor') }, { text: t('Revisá la presión de gas de entrada', 'Check the inlet gas pressure') }] },
            { failure: 'ELU', title: t('Pierde refrigerante', 'Coolant leak'), trade: 'mechanical', minutes: 180, weight: 2,
              tasks: [{ text: t('Cambiá la manguera que pierde', 'Replace the leaking hose') }, { text: t('Completá el refrigerante', 'Top up the coolant') }] },
            { failure: 'FTS', title: t('No arranca', "Won't start"), trade: 'electrical', minutes: 120, uses: { battery: 2 }, weight: 1,
              tasks: [{ text: t('Cambiá las dos baterías', 'Replace both batteries') }, { text: t('Revisá el motor de arranque', 'Check the starter motor') }] },
        ],
    },
    'fire-pump': {
        mtbf: 40_000,
        plans: [
            { title: t('Prueba semanal en marcha', 'Weekly run test'), trade: 'mechanical', days: 7, minutes: 60, stop: false,
              tasks: [{ text: t('Hacela andar media hora', 'Run it for half an hour') }, { text: t('Presión de descarga', 'Discharge pressure'), unit: 'bar', low: 9 }] },
            { title: t('Baterías de arranque', 'Starting batteries'), trade: 'electrical', days: 14, minutes: 45, stop: false, tasks: [battery] },
        ],
        repairs: [
            { failure: 'FTS', title: t('No arranca', "Won't start"), trade: 'electrical', minutes: 120, uses: { battery: 2 },
              tasks: [{ text: t('Cambiá las dos baterías', 'Replace both batteries') }, { text: t('Revisá el motor de arranque', 'Check the starter motor') }] },
        ],
    },
    separator: {
        mtbf: 12_000,
        plans: [
            { title: t('Nivel y alarmas', 'Level and alarms'), trade: 'instruments', days: 14, minutes: 90, stop: false,
              tasks: [{ text: t('Compará el nivel con el visor', 'Check the level against the sight glass') }, { text: t('Probá la alarma de nivel alto', 'Test the high-level alarm') }] },
        ],
        repairs: [
            { failure: 'AIR', title: t('El nivel marca mal', 'Wrong level reading'), trade: 'instruments', minutes: 120, uses: { transmitter: 1 },
              tasks: [{ text: t('Cambiá el transmisor de nivel', 'Replace the level transmitter') }, { text: t('Calibralo contra el visor', 'Calibrate it against the sight glass') }] },
        ],
    },
};

type Unit = [tag: string, kind: keyof typeof KINDS, name: Text];
export const AREAS: { name: Text; duties: { name: Text; needed: number; units: Unit[] }[] }[] = [
    { name: t('Compresión', 'Compression'), duties: [
        { name: t('Compresión de gas', 'Gas compression'), needed: 2, units: [
            ['K-201', 'gas-compressor', t('Motocompresor 1', 'Engine compressor 1')],
            ['K-202', 'gas-compressor', t('Motocompresor 2', 'Engine compressor 2')],
            ['K-203', 'gas-compressor', t('Motocompresor 3', 'Engine compressor 3')]] },
        { name: t('Enfriamiento de gas', 'Gas cooling'), needed: 1, units: [['AC-204', 'air-cooler', t('Aeroenfriador', 'Air cooler')]] },
    ] },
    { name: t('Entrada', 'Inlet'), duties: [
        { name: t('Separación', 'Separation'), needed: 1, units: [['V-101', 'separator', t('Separador de entrada', 'Inlet separator')]] },
        { name: t('Bombeo de condensado', 'Condensate pumping'), needed: 1, units: [
            ['P-102A', 'pump', t('Bomba de condensado A', 'Condensate pump A')], ['P-102B', 'pump', t('Bomba de condensado B', 'Condensate pump B')]] },
    ] },
    { name: t('Tratamiento', 'Treating'), duties: [
        { name: t('Circulación de amina', 'Amine circulation'), needed: 1, units: [
            ['P-301A', 'pump', t('Bomba de amina A', 'Amine pump A')], ['P-301B', 'pump', t('Bomba de amina B', 'Amine pump B')]] },
        { name: t('Intercambio de calor', 'Heat exchange'), needed: 1, units: [['E-302', 'plate-exchanger', t('Intercambiador de amina', 'Amine exchanger')]] },
        { name: t('Regeneración de amina', 'Amine regeneration'), needed: 1, units: [['H-303', 'heater', t('Rehervidor', 'Reboiler')]] },
        { name: t('Circulación de glicol', 'Glycol circulation'), needed: 1, units: [
            ['P-304A', 'pump', t('Bomba de glicol A', 'Glycol pump A')], ['P-304B', 'pump', t('Bomba de glicol B', 'Glycol pump B')]] },
        { name: t('Refrigeración', 'Refrigeration'), needed: 1, units: [['K-305', 'screw-compressor', t('Compresor de propano', 'Propane compressor')]] },
    ] },
    { name: t('Servicios', 'Utilities'), duties: [
        { name: t('Electricidad', 'Power'), needed: 1, units: [
            ['G-401', 'generator', t('Motogenerador 1', 'Generator set 1')], ['G-402', 'generator', t('Motogenerador 2', 'Generator set 2')]] },
        { name: t('Aire de instrumentos', 'Instrument air'), needed: 1, units: [
            ['K-403A', 'screw-compressor', t('Compresor de aire A', 'Air compressor A')], ['K-403B', 'screw-compressor', t('Compresor de aire B', 'Air compressor B')]] },
        { name: t('Red contra incendio', 'Fire water'), needed: 0, units: [['P-404', 'fire-pump', t('Bomba contra incendio', 'Fire pump')]] },
    ] },
];
