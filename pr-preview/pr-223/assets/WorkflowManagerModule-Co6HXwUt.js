const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["assets/Modeler-B2py_owh.js"])))=>i.map(i=>d[i]);
import{t as e}from"./federation-runtime-aXw77Ba5.js";import"./vendor-W3V0zGzv.js";import{Ft as t,J as n,L as r,Rn as i,X as a,Xt as o,en as s,j as c,jn as l,r as u,t as d,un as f,ur as p}from"./lucide-icons-DKOk2Z5q.js";import{n as m,t as h}from"./useUiFeedbackStore-CVwDMsgd.js";import{t as g}from"./react-core-BEhqkRQo.js";import{O as _}from"./jspdf-vendor-Cktgdic7.js";var v=[{id:`fcl-spain-export`,name:`Exportación Marítima FCL Estándar (Valencia / Algeciras / Barcelona)`,category:`FCL`,description:`Flujo operativo integral para carga contenerizada completa (FCL 20'/40'/40'HC). Control de Booking, transporte terrestre, pesaje VGM SOLAS, despacho DUA AEAT (Circuitos Verde/Naranja/Rojo con PIF), entrega en terminal portuaria antes de Cut-Off y emisión de Bill of Lading (B/L).`,ports:[`Valencia (ESVLC)`,`Algeciras (ESALG)`,`Barcelona (ESBCN)`,`Bilbao (ESBIO)`],carrierSupport:[`MSC`,`Maersk`,`CMA CGM`,`Hapag-Lloyd`,`Cosco Shipping`,`ONE`],estimatedTransitTime:`5 - 7 días pre-embarque`,milestones:[`Confirmación Booking Naviera`,`Posicionamiento en Fábrica / Depot`,`Pesaje Oficial VGM SOLAS (VERMAS)`,`Declaración DUA Exportación (AEAT / LER)`,`Entrada Terminal Portuaria (CSP / APM / BEST)`,`Carga a Bordo (Shipped on Board)`,`Emisión B/L Master / House`],xml:`<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" id="Definitions_FCL_Export" targetNamespace="http://atlas-logistics.es/bpmn/maritime">
  <bpmn:process id="Process_FCL_Export_ES" name="Exportación Marítima FCL desde España" isExecutable="true">
    <bpmn:startEvent id="Start_FCL_Order" name="Solicitud de Reserva FCL">
      <bpmn:outgoing>Flow_To_Booking</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:task id="Task_Booking_Carrier" name="1. Solicitud &amp; Confirmación Booking (MSC/Maersk/CMA CGM)">
      <bpmn:incoming>Flow_To_Booking</bpmn:incoming>
      <bpmn:outgoing>Flow_To_Positioning</bpmn:outgoing>
    </bpmn:task>
    <bpmn:task id="Task_Container_Positioning" name="2. Posicionamiento Terrestre &amp; Carga Fábrica (Precinto ISO 17712)">
      <bpmn:incoming>Flow_To_Positioning</bpmn:incoming>
      <bpmn:outgoing>Flow_To_VGM</bpmn:outgoing>
    </bpmn:task>
    <bpmn:task id="Task_VGM_SOLAS" name="3. Pesaje Certificado VGM SOLAS (Método 1 / EDI VERMAS)">
      <bpmn:incoming>Flow_To_VGM</bpmn:incoming>
      <bpmn:outgoing>Flow_To_DUA</bpmn:outgoing>
    </bpmn:task>
    <bpmn:task id="Task_Customs_DUA" name="4. Confección &amp; Transmisión DUA Exportación (AEAT)">
      <bpmn:incoming>Flow_To_DUA</bpmn:incoming>
      <bpmn:outgoing>Flow_To_Gateway_Customs</bpmn:outgoing>
    </bpmn:task>
    <bpmn:exclusiveGateway id="Gateway_Customs_Circuit" name="Evaluación Circuito Aduanero">
      <bpmn:incoming>Flow_To_Gateway_Customs</bpmn:incoming>
      <bpmn:outgoing>Flow_Green_Channel</bpmn:outgoing>
      <bpmn:outgoing>Flow_Red_Orange_Channel</bpmn:outgoing>
    </bpmn:exclusiveGateway>
    <bpmn:task id="Task_Physical_Inspection_PIF" name="4b. Inspección Física / Documental (PIF / Escáner)">
      <bpmn:incoming>Flow_Red_Orange_Channel</bpmn:incoming>
      <bpmn:outgoing>Flow_From_PIF</bpmn:outgoing>
    </bpmn:task>
    <bpmn:task id="Task_Port_Terminal_GateIn" name="5. Entrada en Terminal Portuaria (Control Port Cut-Off)">
      <bpmn:incoming>Flow_Green_Channel</bpmn:incoming>
      <bpmn:incoming>Flow_From_PIF</bpmn:incoming>
      <bpmn:outgoing>Flow_To_Stowage</bpmn:outgoing>
    </bpmn:task>
    <bpmn:task id="Task_Vessel_Loading" name="6. Estiba en Buque &amp; Confirmación Shipped on Board">
      <bpmn:incoming>Flow_To_Stowage</bpmn:incoming>
      <bpmn:outgoing>Flow_To_BL</bpmn:outgoing>
    </bpmn:task>
    <bpmn:task id="Task_BL_Release" name="7. Emisión y Liberación Bill of Lading (MBL/HBL Telex Release)">
      <bpmn:incoming>Flow_To_BL</bpmn:incoming>
      <bpmn:outgoing>Flow_To_End</bpmn:outgoing>
    </bpmn:task>
    <bpmn:endEvent id="End_FCL_Export" name="Exportación FCL Zarpe &amp; Notificación Consignee">
      <bpmn:incoming>Flow_To_End</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_To_Booking" sourceRef="Start_FCL_Order" targetRef="Task_Booking_Carrier" />
    <bpmn:sequenceFlow id="Flow_To_Positioning" sourceRef="Task_Booking_Carrier" targetRef="Task_Container_Positioning" />
    <bpmn:sequenceFlow id="Flow_To_VGM" sourceRef="Task_Container_Positioning" targetRef="Task_VGM_SOLAS" />
    <bpmn:sequenceFlow id="Flow_To_DUA" sourceRef="Task_VGM_SOLAS" targetRef="Task_Customs_DUA" />
    <bpmn:sequenceFlow id="Flow_To_Gateway_Customs" sourceRef="Task_Customs_DUA" targetRef="Gateway_Customs_Circuit" />
    <bpmn:sequenceFlow id="Flow_Green_Channel" name="Circuito Verde (Levante Inmediato)" sourceRef="Gateway_Customs_Circuit" targetRef="Task_Port_Terminal_GateIn" />
    <bpmn:sequenceFlow id="Flow_Red_Orange_Channel" name="Circuito Naranja / Rojo" sourceRef="Gateway_Customs_Circuit" targetRef="Task_Physical_Inspection_PIF" />
    <bpmn:sequenceFlow id="Flow_From_PIF" sourceRef="Task_Physical_Inspection_PIF" targetRef="Task_Port_Terminal_GateIn" />
    <bpmn:sequenceFlow id="Flow_To_Stowage" sourceRef="Task_Port_Terminal_GateIn" targetRef="Task_Vessel_Loading" />
    <bpmn:sequenceFlow id="Flow_To_BL" sourceRef="Task_Vessel_Loading" targetRef="Task_BL_Release" />
    <bpmn:sequenceFlow id="Flow_To_End" sourceRef="Task_BL_Release" targetRef="End_FCL_Export" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="BPMNDiagram_1">
    <bpmndi:BPMNPlane id="BPMNPlane_1" bpmnElement="Process_FCL_Export_ES">
      <bpmndi:BPMNShape id="Start_FCL_Order_di" bpmnElement="Start_FCL_Order">
        <dc:Bounds x="80" y="162" width="36" height="36" />
        <bpmndi:BPMNLabel>
          <dc:Bounds x="56" y="205" width="85" height="27" />
        </bpmndi:BPMNLabel>
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Booking_Carrier_di" bpmnElement="Task_Booking_Carrier">
        <dc:Bounds x="160" y="140" width="130" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Container_Positioning_di" bpmnElement="Task_Container_Positioning">
        <dc:Bounds x="330" y="140" width="130" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_VGM_SOLAS_di" bpmnElement="Task_VGM_SOLAS">
        <dc:Bounds x="500" y="140" width="130" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Customs_DUA_di" bpmnElement="Task_Customs_DUA">
        <dc:Bounds x="670" y="140" width="130" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Gateway_Customs_Circuit_di" bpmnElement="Gateway_Customs_Circuit" isMarkerVisible="true">
        <dc:Bounds x="840" y="155" width="50" height="50" />
        <bpmndi:BPMNLabel>
          <dc:Bounds x="825" y="118" width="80" height="27" />
        </bpmndi:BPMNLabel>
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Physical_Inspection_PIF_di" bpmnElement="Task_Physical_Inspection_PIF">
        <dc:Bounds x="800" y="270" width="130" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Port_Terminal_GateIn_di" bpmnElement="Task_Port_Terminal_GateIn">
        <dc:Bounds x="970" y="140" width="130" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Vessel_Loading_di" bpmnElement="Task_Vessel_Loading">
        <dc:Bounds x="1140" y="140" width="130" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_BL_Release_di" bpmnElement="Task_BL_Release">
        <dc:Bounds x="1310" y="140" width="130" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="End_FCL_Export_di" bpmnElement="End_FCL_Export">
        <dc:Bounds x="1482" y="162" width="36" height="36" />
        <bpmndi:BPMNLabel>
          <dc:Bounds x="1458" y="205" width="86" height="40" />
        </bpmndi:BPMNLabel>
      </bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="Flow_To_Booking_di" bpmnElement="Flow_To_Booking">
        <di:waypoint x="116" y="180" />
        <di:waypoint x="160" y="180" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_To_Positioning_di" bpmnElement="Flow_To_Positioning">
        <di:waypoint x="290" y="180" />
        <di:waypoint x="330" y="180" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_To_VGM_di" bpmnElement="Flow_To_VGM">
        <di:waypoint x="460" y="180" />
        <di:waypoint x="500" y="180" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_To_DUA_di" bpmnElement="Flow_To_DUA">
        <di:waypoint x="630" y="180" />
        <di:waypoint x="670" y="180" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_To_Gateway_Customs_di" bpmnElement="Flow_To_Gateway_Customs">
        <di:waypoint x="800" y="180" />
        <di:waypoint x="840" y="180" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Green_Channel_di" bpmnElement="Flow_Green_Channel">
        <di:waypoint x="890" y="180" />
        <di:waypoint x="970" y="180" />
        <bpmndi:BPMNLabel>
          <dc:Bounds x="891" y="146" width="78" height="27" />
        </bpmndi:BPMNLabel>
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Red_Orange_Channel_di" bpmnElement="Flow_Red_Orange_Channel">
        <di:waypoint x="865" y="205" />
        <di:waypoint x="865" y="270" />
        <bpmndi:BPMNLabel>
          <dc:Bounds x="873" y="226" width="84" height="27" />
        </bpmndi:BPMNLabel>
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_From_PIF_di" bpmnElement="Flow_From_PIF">
        <di:waypoint x="930" y="310" />
        <di:waypoint x="1035" y="310" />
        <di:waypoint x="1035" y="220" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_To_Stowage_di" bpmnElement="Flow_To_Stowage">
        <di:waypoint x="1100" y="180" />
        <di:waypoint x="1140" y="180" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_To_BL_di" bpmnElement="Flow_To_BL">
        <di:waypoint x="1270" y="180" />
        <di:waypoint x="1310" y="180" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_To_End_di" bpmnElement="Flow_To_End">
        <di:waypoint x="1440" y="180" />
        <di:waypoint x="1482" y="180" />
      </bpmndi:BPMNEdge>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>`},{id:`lcl-groupage-export`,name:`Exportación Marítima LCL / Consolidación Grupaje (CFS)`,category:`LCL`,description:`Flujo para consolidación de carga parcial y grupaje en almacén regulador (CFS). Incluye cubicaje, pesado individual, confección de DUA de exportación por partida, carga en contenedor consolidador (Stuffing), pesaje conjunto VGM, emisión de House B/L por cliente y Master B/L a agente desconsolidador en destino.`,ports:[`Valencia (CFS VLC)`,`Barcelona (CFS ZAL)`,`Bilbao (CFS Santurtzi)`],carrierSupport:[`Consolidadores Marítimos (Vanguard, ECU Worldwide, Neutral Virgin)`],estimatedTransitTime:`7 - 10 días consolidación y zarpe`,milestones:[`Recepción en Almacén Regulador CFS`,`Control de Pesos & Volúmenes (CBM)`,`Despacho Aduanero Partida Individual DUA`,`Consolidación & Estiba en Contenedor (Stuffing)`,`Pesaje Conjunto VGM SOLAS`,`Entrada a Terminal Portuaria`,`Emisión House B/L a Clientes & Master B/L a Agente`],xml:`<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" id="Definitions_LCL_Export" targetNamespace="http://atlas-logistics.es/bpmn/maritime">
  <bpmn:process id="Process_LCL_Export_ES" name="Exportación Marítima LCL Grupaje" isExecutable="true">
    <bpmn:startEvent id="Start_LCL_Reception" name="Recepción Bultos en Almacén CFS">
      <bpmn:outgoing>Flow_LCL_1</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:task id="Task_LCL_Verification" name="1. Inspección de Bultos, Cubicaje (CBM) &amp; Pesaje">
      <bpmn:incoming>Flow_LCL_1</bpmn:incoming>
      <bpmn:outgoing>Flow_LCL_2</bpmn:outgoing>
    </bpmn:task>
    <bpmn:task id="Task_LCL_Customs" name="2. Tramitación DUA Exportación por Partida Individual">
      <bpmn:incoming>Flow_LCL_2</bpmn:incoming>
      <bpmn:outgoing>Flow_LCL_3</bpmn:outgoing>
    </bpmn:task>
    <bpmn:task id="Task_LCL_Stuffing" name="3. Consolidación &amp; Llenado de Contenedor (Stuffing)">
      <bpmn:incoming>Flow_LCL_3</bpmn:incoming>
      <bpmn:outgoing>Flow_LCL_4</bpmn:outgoing>
    </bpmn:task>
    <bpmn:task id="Task_LCL_VGM" name="4. Precintado &amp; Emisión VGM Contenedor Consolidado">
      <bpmn:incoming>Flow_LCL_4</bpmn:incoming>
      <bpmn:outgoing>Flow_LCL_5</bpmn:outgoing>
    </bpmn:task>
    <bpmn:task id="Task_LCL_Terminal" name="5. Transferencia a Terminal Portuaria y Embarque">
      <bpmn:incoming>Flow_LCL_5</bpmn:incoming>
      <bpmn:outgoing>Flow_LCL_6</bpmn:outgoing>
    </bpmn:task>
    <bpmn:task id="Task_LCL_BLs" name="6. Emisión HBLs a Clientes y MBL a Agente Destino">
      <bpmn:incoming>Flow_LCL_6</bpmn:incoming>
      <bpmn:outgoing>Flow_LCL_7</bpmn:outgoing>
    </bpmn:task>
    <bpmn:endEvent id="End_LCL_Export" name="Contenedor LCL en Tránsito con Pre-Alerta Destino">
      <bpmn:incoming>Flow_LCL_7</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_LCL_1" sourceRef="Start_LCL_Reception" targetRef="Task_LCL_Verification" />
    <bpmn:sequenceFlow id="Flow_LCL_2" sourceRef="Task_LCL_Verification" targetRef="Task_LCL_Customs" />
    <bpmn:sequenceFlow id="Flow_LCL_3" sourceRef="Task_LCL_Customs" targetRef="Task_LCL_Stuffing" />
    <bpmn:sequenceFlow id="Flow_LCL_4" sourceRef="Task_LCL_Stuffing" targetRef="Task_LCL_VGM" />
    <bpmn:sequenceFlow id="Flow_LCL_5" sourceRef="Task_LCL_VGM" targetRef="Task_LCL_Terminal" />
    <bpmn:sequenceFlow id="Flow_LCL_6" sourceRef="Task_LCL_Terminal" targetRef="Task_LCL_BLs" />
    <bpmn:sequenceFlow id="Flow_LCL_7" sourceRef="Task_LCL_BLs" targetRef="End_LCL_Export" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="BPMNDiagram_LCL">
    <bpmndi:BPMNPlane id="BPMNPlane_LCL" bpmnElement="Process_LCL_Export_ES">
      <bpmndi:BPMNShape id="Start_LCL_di" bpmnElement="Start_LCL_Reception">
        <dc:Bounds x="80" y="162" width="36" height="36" />
        <bpmndi:BPMNLabel>
          <dc:Bounds x="56" y="205" width="85" height="27" />
        </bpmndi:BPMNLabel>
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_LCL_Verification_di" bpmnElement="Task_LCL_Verification">
        <dc:Bounds x="160" y="140" width="130" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_LCL_Customs_di" bpmnElement="Task_LCL_Customs">
        <dc:Bounds x="330" y="140" width="130" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_LCL_Stuffing_di" bpmnElement="Task_LCL_Stuffing">
        <dc:Bounds x="500" y="140" width="130" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_LCL_VGM_di" bpmnElement="Task_LCL_VGM">
        <dc:Bounds x="670" y="140" width="130" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_LCL_Terminal_di" bpmnElement="Task_LCL_Terminal">
        <dc:Bounds x="840" y="140" width="130" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_LCL_BLs_di" bpmnElement="Task_LCL_BLs">
        <dc:Bounds x="1010" y="140" width="130" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="End_LCL_di" bpmnElement="End_LCL_Export">
        <dc:Bounds x="1182" y="162" width="36" height="36" />
        <bpmndi:BPMNLabel>
          <dc:Bounds x="1158" y="205" width="85" height="40" />
        </bpmndi:BPMNLabel>
      </bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="Flow_LCL_1_di" bpmnElement="Flow_LCL_1">
        <di:waypoint x="116" y="180" />
        <di:waypoint x="160" y="180" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_LCL_2_di" bpmnElement="Flow_LCL_2">
        <di:waypoint x="290" y="180" />
        <di:waypoint x="330" y="180" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_LCL_3_di" bpmnElement="Flow_LCL_3">
        <di:waypoint x="460" y="180" />
        <di:waypoint x="500" y="180" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_LCL_4_di" bpmnElement="Flow_LCL_4">
        <di:waypoint x="630" y="180" />
        <di:waypoint x="670" y="180" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_LCL_5_di" bpmnElement="Flow_LCL_5">
        <di:waypoint x="800" y="180" />
        <di:waypoint x="840" y="180" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_LCL_6_di" bpmnElement="Flow_LCL_6">
        <di:waypoint x="970" y="180" />
        <di:waypoint x="1010" y="180" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_LCL_7_di" bpmnElement="Flow_LCL_7">
        <di:waypoint x="1140" y="180" />
        <di:waypoint x="1182" y="180" />
      </bpmndi:BPMNEdge>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>`},{id:`reefer-imo-export`,name:`Exportación Especial: Mercancías Peligrosas (IMO) & Reefer Frío`,category:`SPECIAL`,description:`Flujo técnico de alta criticidad para productos químicos, inflamables o perecederos farmacéuticos/alimentarios bajo temperatura dirigida. Incluye validación de Ficha MSDS y Declaración IMO, Pre-Trip Inspection (PTI) de unidad Reefer, etiquetado Placarding, inspección Soivre/Fitosanitario y embarque directo (Direct Hit) en terminal.`,ports:[`Algeciras (APM Reefer Gate)`,`Valencia (CSP Coolport)`,`Barcelona (BEST Reefer Depot)`],carrierSupport:[`MSC Reefer`,`Maersk Cold-Chain`,`CMA CGM Climactive`,`Hapag-Lloyd ExtraFresh`],estimatedTransitTime:`3 - 5 días control riguroso`,milestones:[`Aprobación Dpto. Mercancías Peligrosas Naviera (IMO)`,`Pre-Trip Inspection (PTI) & Ajuste SetPoint`,`Etiquetado Rombo Peligro (Placarding IMO)`,`Certificados Para-aduaneros (SOIVRE / Fito / Sanidad)`,`Pesaje VGM de Alta Precisión`,`Acceso Vía Rápida Terminal (Direct Hit)`,`Monitoreo Continuo DataLogger en Tránsito`],xml:`<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" id="Definitions_IMO_Reefer" targetNamespace="http://atlas-logistics.es/bpmn/maritime">
  <bpmn:process id="Process_IMO_Reefer_Export" name="Exportación Marítima IMO y Reefer" isExecutable="true">
    <bpmn:startEvent id="Start_Special_Order" name="Solicitud Carga IMO / Reefer">
      <bpmn:outgoing>Flow_Spec_1</bpmn:outgoing>
    </bpmn:startEvent>
    <bpmn:task id="Task_IMO_Approval" name="1. Aprobación Técnica MSDS &amp; Clases IMO por Naviera">
      <bpmn:incoming>Flow_Spec_1</bpmn:incoming>
      <bpmn:outgoing>Flow_Spec_2</bpmn:outgoing>
    </bpmn:task>
    <bpmn:task id="Task_Reefer_PTI" name="2. Inspección PTI &amp; Pre-Enfriamiento de la Unidad Reefer">
      <bpmn:incoming>Flow_Spec_2</bpmn:incoming>
      <bpmn:outgoing>Flow_Spec_3</bpmn:outgoing>
    </bpmn:task>
    <bpmn:task id="Task_Placarding_Loading" name="3. Carga con Placarding IMO &amp; Colocación Datalogger Frío">
      <bpmn:incoming>Flow_Spec_3</bpmn:incoming>
      <bpmn:outgoing>Flow_Spec_4</bpmn:outgoing>
    </bpmn:task>
    <bpmn:task id="Task_ParaCustoms_Inspection" name="4. Inspección SOIVRE / Fitosanitario / Sanidad Exterior">
      <bpmn:incoming>Flow_Spec_4</bpmn:incoming>
      <bpmn:outgoing>Flow_Spec_5</bpmn:outgoing>
    </bpmn:task>
    <bpmn:task id="Task_Direct_Hit_Terminal" name="5. Entrada Direct Hit en Terminal &amp; Conexión Eléctrica">
      <bpmn:incoming>Flow_Spec_5</bpmn:incoming>
      <bpmn:outgoing>Flow_Spec_6</bpmn:outgoing>
    </bpmn:task>
    <bpmn:task id="Task_Special_BL" name="6. Emisión B/L con Cláusulas IMO &amp; Temp Control">
      <bpmn:incoming>Flow_Spec_6</bpmn:incoming>
      <bpmn:outgoing>Flow_Spec_7</bpmn:outgoing>
    </bpmn:task>
    <bpmn:endEvent id="End_Special_Export" name="Zarpe Seguro Monitoreado 24/7">
      <bpmn:incoming>Flow_Spec_7</bpmn:incoming>
    </bpmn:endEvent>
    <bpmn:sequenceFlow id="Flow_Spec_1" sourceRef="Start_Special_Order" targetRef="Task_IMO_Approval" />
    <bpmn:sequenceFlow id="Flow_Spec_2" sourceRef="Task_IMO_Approval" targetRef="Task_Reefer_PTI" />
    <bpmn:sequenceFlow id="Flow_Spec_3" sourceRef="Task_Reefer_PTI" targetRef="Task_Placarding_Loading" />
    <bpmn:sequenceFlow id="Flow_Spec_4" sourceRef="Task_Placarding_Loading" targetRef="Task_ParaCustoms_Inspection" />
    <bpmn:sequenceFlow id="Flow_Spec_5" sourceRef="Task_ParaCustoms_Inspection" targetRef="Task_Direct_Hit_Terminal" />
    <bpmn:sequenceFlow id="Flow_Spec_6" sourceRef="Task_Direct_Hit_Terminal" targetRef="Task_Special_BL" />
    <bpmn:sequenceFlow id="Flow_Spec_7" sourceRef="Task_Special_BL" targetRef="End_Special_Export" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="BPMNDiagram_IMO">
    <bpmndi:BPMNPlane id="BPMNPlane_IMO" bpmnElement="Process_IMO_Reefer_Export">
      <bpmndi:BPMNShape id="Start_Special_di" bpmnElement="Start_Special_Order">
        <dc:Bounds x="80" y="162" width="36" height="36" />
        <bpmndi:BPMNLabel>
          <dc:Bounds x="56" y="205" width="85" height="27" />
        </bpmndi:BPMNLabel>
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_IMO_Approval_di" bpmnElement="Task_IMO_Approval">
        <dc:Bounds x="160" y="140" width="130" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Reefer_PTI_di" bpmnElement="Task_Reefer_PTI">
        <dc:Bounds x="330" y="140" width="130" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Placarding_Loading_di" bpmnElement="Task_Placarding_Loading">
        <dc:Bounds x="500" y="140" width="130" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_ParaCustoms_Inspection_di" bpmnElement="Task_ParaCustoms_Inspection">
        <dc:Bounds x="670" y="140" width="130" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Direct_Hit_Terminal_di" bpmnElement="Task_Direct_Hit_Terminal">
        <dc:Bounds x="840" y="140" width="130" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Task_Special_BL_di" bpmnElement="Task_Special_BL">
        <dc:Bounds x="1010" y="140" width="130" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="End_Special_di" bpmnElement="End_Special_Export">
        <dc:Bounds x="1182" y="162" width="36" height="36" />
        <bpmndi:BPMNLabel>
          <dc:Bounds x="1158" y="205" width="85" height="27" />
        </bpmndi:BPMNLabel>
      </bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="Flow_Spec_1_di" bpmnElement="Flow_Spec_1">
        <di:waypoint x="116" y="180" />
        <di:waypoint x="160" y="180" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Spec_2_di" bpmnElement="Flow_Spec_2">
        <di:waypoint x="290" y="180" />
        <di:waypoint x="330" y="180" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Spec_3_di" bpmnElement="Flow_Spec_3">
        <di:waypoint x="460" y="180" />
        <di:waypoint x="500" y="180" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Spec_4_di" bpmnElement="Flow_Spec_4">
        <di:waypoint x="630" y="180" />
        <di:waypoint x="670" y="180" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Spec_5_di" bpmnElement="Flow_Spec_5">
        <di:waypoint x="800" y="180" />
        <di:waypoint x="840" y="180" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Spec_6_di" bpmnElement="Flow_Spec_6">
        <di:waypoint x="970" y="180" />
        <di:waypoint x="1010" y="180" />
      </bpmndi:BPMNEdge>
      <bpmndi:BPMNEdge id="Flow_Spec_7_di" bpmnElement="Flow_Spec_7">
        <di:waypoint x="1140" y="180" />
        <di:waypoint x="1182" y="180" />
      </bpmndi:BPMNEdge>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>`}],y=g(),{useEffect:b,useRef:x,useState:S}=await e(`react`);function C(){let e=x(null),g=x(null),[C,w]=S(!1),[T,E]=S(`Exportación Marítima FCL - ESVLC`),[D,O]=S(!1),[k,A]=S(!1),[j,M]=S(v[0]),[N,P]=S(!1);b(()=>{let t=!1,n=null;if(e.current){let r=e.current;r.replaceChildren(),_(async()=>{let{default:e}=await import(`./Modeler-B2py_owh.js`);return{default:e}},__vite__mapDeps([0])).then(({default:i})=>{if(!t&&e.current)return n=new i({container:r}),g.current=n,n.on(`import.done`,()=>{if(t)return;let e=n?.get(`canvas`);e&&e.zoom(`fit-viewport`,`auto`)}),n.importXML(v[0].xml)}).catch(e=>{t||console.error(`Error al importar diagrama BPMN inicial:`,e)})}return()=>{if(t=!0,n)try{n.destroy()}catch{}g.current=null}},[]);let F=()=>{g.current&&(g.current.get?.(`canvas`))?.zoom?.(`fit-viewport`,`auto`)},I=async e=>{if(g.current)try{await g.current.importXML(e.xml),E(e.name),M(e),A(!1),F()}catch(e){console.error(`Error al cargar la plantilla:`,e),h.error(`No se pudo cargar la plantilla seleccionada.`,`Workflow BPMN`)}};return(0,y.jsxs)(`div`,{className:`flex flex-col h-full bg-slate-950 p-5 overflow-hidden text-slate-100`,children:[(0,y.jsxs)(`div`,{className:`flex flex-wrap items-center justify-between gap-4 mb-4 shrink-0 border-b border-slate-800/80 pb-4`,children:[(0,y.jsxs)(`div`,{children:[(0,y.jsxs)(`h1`,{className:`text-xl font-black text-white flex items-center gap-3 tracking-wider`,children:[(0,y.jsx)(p,{className:`text-indigo-400`,size:24}),`BPMN MODELER - EXPORTACIÓN MARÍTIMA`]}),(0,y.jsxs)(`p`,{className:`text-xs text-slate-400 mt-0.5 flex items-center gap-2`,children:[(0,y.jsx)(`span`,{children:`España: Valencia (VLC) · Algeciras (ALG) · Barcelona (BCN) · Bilbao (BIO)`}),(0,y.jsx)(`span`,{className:`w-1 h-1 rounded-full bg-slate-600`}),(0,y.jsx)(`span`,{className:`text-emerald-400 font-medium`,children:`SOLAS VGM & DUA AEAT Compliance`})]})]}),(0,y.jsxs)(`div`,{className:`flex flex-wrap items-center gap-2.5`,children:[(0,y.jsxs)(`button`,{onClick:()=>A(!0),className:`flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-300 border border-indigo-500/40 text-xs font-bold transition-all shadow-md`,children:[(0,y.jsx)(r,{size:15}),`Plantillas Marítimas`,(0,y.jsx)(`span`,{className:`px-1.5 py-0.2 bg-indigo-500/30 rounded text-[10px]`,children:v.length})]}),(0,y.jsxs)(`div`,{className:`flex items-center gap-2 bg-slate-900 px-3 py-1.5 rounded-lg border border-slate-800`,children:[(0,y.jsx)(o,{className:`text-slate-400`,size:14}),(0,y.jsx)(`input`,{type:`text`,value:T,onChange:e=>E(e.target.value),className:`bg-transparent text-white outline-none w-56 text-xs`,placeholder:`Nombre del Workflow`})]}),(0,y.jsx)(`button`,{onClick:async()=>{if(g.current){w(!0);try{let{xml:e}=await g.current.saveXML({format:!0});(await fetch(`/api/bpmn/diagrams`,{method:`POST`,headers:{"Content-Type":`application/json`},body:JSON.stringify({name:T,description:j.description,xmlContent:e})})).ok?(O(!0),setTimeout(()=>O(!1),3e3)):h.error(`Error al guardar el flujo de trabajo en el servidor.`,`Workflow BPMN`)}catch(e){console.error(e),h.error(`Error al conectar con la API de BPMN.`,`Workflow BPMN`)}finally{w(!1)}}},disabled:C,className:`flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-bold transition-all duration-300 shadow-md ${D?`bg-emerald-500/20 text-emerald-400 border border-emerald-500/50`:`bg-indigo-600 hover:bg-indigo-500 text-white shadow-indigo-600/20`}`,children:D?(0,y.jsxs)(y.Fragment,{children:[(0,y.jsx)(l,{size:15}),`Guardado!`]}):C?`Guardando...`:(0,y.jsxs)(y.Fragment,{children:[(0,y.jsx)(n,{size:15}),`Publicar Flujo`]})})]})]}),(0,y.jsxs)(`div`,{className:`flex items-center justify-between bg-slate-900/90 border border-slate-800/80 rounded-lg px-3 py-1.5 mb-3 shrink-0 text-xs`,children:[(0,y.jsxs)(`div`,{className:`flex items-center gap-4 text-slate-300`,children:[(0,y.jsxs)(`div`,{className:`flex items-center gap-1.5 font-medium`,children:[(0,y.jsx)(`span`,{className:`w-2 h-2 rounded-full bg-emerald-400 animate-pulse`}),(0,y.jsx)(`span`,{children:`Plantilla Activa:`}),(0,y.jsx)(`span`,{className:`text-white font-bold`,children:j.name})]}),(0,y.jsx)(`span`,{className:`text-slate-600`,children:`|`}),(0,y.jsxs)(`div`,{className:`flex items-center gap-1 text-slate-400`,children:[(0,y.jsx)(t,{size:13,className:`text-indigo-400`}),(0,y.jsxs)(`span`,{children:[`Hitos: `,j.milestones.length,` etapas`]})]})]}),(0,y.jsxs)(`div`,{className:`flex items-center gap-2`,children:[(0,y.jsxs)(`button`,{onClick:F,className:`flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 transition`,title:`Ajustar al lienzo`,children:[(0,y.jsx)(d,{size:13}),(0,y.jsx)(`span`,{children:`Ajustar Vista`})]}),(0,y.jsxs)(`button`,{onClick:()=>{let e=`# Procedimiento Operativo Estandarizado (SOP)
## ${j.name}
**Atlas Logistics ERP - Módulo de Exportación Marítima**
*Fecha de generación:* ${new Date().toLocaleDateString(`es-ES`)}

---

### 1. Alcance y Aplicabilidad
- **Modalidad:** ${j.category}
- **Puertos de Operación:** ${j.ports.join(`, `)}
- **Navieras / Consolidadores:** ${j.carrierSupport.join(`, `)}
- **Tiempo de Gestión Estimado:** ${j.estimatedTransitTime}

---

### 2. Descripción Operativa
${j.description}

---

### 3. Hitos Clave de Cumplimiento Normativo
${j.milestones.map((e,t)=>`${t+1}. **${e}**`).join(`
`)}

---

### 4. Directrices Aduaneras y Portuarias en España
1. **DUA de Exportación (AEAT):** Obligatorio obtener el LER (Levante de Exportación con MRN) antes de la entrada del contenedor al recinto aduanero portuario.
2. **Convenio SOLAS (VGM):** La masa bruta verificada debe transmitirse a la terminal vía EDI (VERMAS) antes del Cut-Off de peso de la escala.
3. **Control de Precinto:** Precinto de alta seguridad homologado según norma **ISO/PAS 17712**.
4. **Circuito Rojo/Naranja:** En caso de no concesión de Levante automático, solicitar posicionamiento urgente en el Puesto de Inspección Fronterizo (PIF).

---
*Documento generado automáticamente por Atlas Forwarding Modeler Engine.*
`,t=new Blob([e],{type:`text/markdown;charset=utf-8`}),n=URL.createObjectURL(t),r=document.createElement(`a`);r.href=n,r.download=`SOP_${j.id.toUpperCase()}.md`,r.click(),URL.revokeObjectURL(n),P(!0),setTimeout(()=>P(!1),3e3)},className:`flex items-center gap-1 px-2.5 py-1 rounded border transition ${N?`bg-emerald-500/20 border-emerald-500/50 text-emerald-300`:`bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-300`}`,title:`Descargar Procedimiento Operativo Estandarizado en Markdown`,children:[(0,y.jsx)(c,{size:13,className:`text-amber-400`}),(0,y.jsx)(`span`,{children:N?`¡SOP Generado!`:`Generar SOP (MD)`})]}),(0,y.jsxs)(`button`,{onClick:async()=>{if(g.current)try{let{xml:e}=await g.current.saveXML({format:!0}),t=new Blob([e],{type:`application/xml`}),n=URL.createObjectURL(t),r=document.createElement(`a`);r.href=n,r.download=`${T.replace(/\s+/g,`_`)}.bpmn`,r.click(),URL.revokeObjectURL(n)}catch(e){console.error(`Error al exportar XML:`,e)}},className:`flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 transition`,title:`Descargar BPMN 2.0 XML`,children:[(0,y.jsx)(s,{size:13}),(0,y.jsx)(`span`,{children:`BPMN XML`})]}),(0,y.jsxs)(`button`,{onClick:async()=>{if(g.current)try{let{svg:e}=await g.current.saveSVG(),t=new Blob([e],{type:`image/svg+xml`}),n=URL.createObjectURL(t),r=document.createElement(`a`);r.href=n,r.download=`${T.replace(/\s+/g,`_`)}.svg`,r.click(),URL.revokeObjectURL(n)}catch(e){console.error(`Error al exportar SVG:`,e)}},className:`flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 transition`,title:`Exportar imagen vectorial SVG`,children:[(0,y.jsx)(f,{size:13}),(0,y.jsx)(`span`,{children:`SVG`})]}),(0,y.jsx)(`button`,{onClick:async()=>{await m({title:`Reiniciar Diagrama BPMN`,message:`¿Deseas reiniciar el diagrama a la plantilla FCL base?`,confirmLabel:`Reiniciar`,tone:`warning`})&&await I(v[0])},className:`flex items-center gap-1 px-2 py-1 rounded hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 transition`,title:`Reiniciar diagrama`,children:(0,y.jsx)(a,{size:13})})]})]}),(0,y.jsx)(`div`,{className:`flex-1 bg-white rounded-xl overflow-hidden shadow-2xl relative border border-slate-800`,children:(0,y.jsx)(`div`,{ref:e,className:`w-full h-full`,style:{background:`#ffffff`}})}),k&&(0,y.jsx)(`div`,{className:`fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4`,children:(0,y.jsxs)(`div`,{className:`bg-slate-900 border border-slate-800 rounded-2xl max-w-3xl w-full max-h-[90vh] flex flex-col shadow-2xl overflow-hidden`,children:[(0,y.jsxs)(`div`,{className:`flex items-center justify-between px-6 py-4 border-b border-slate-800`,children:[(0,y.jsxs)(`div`,{className:`flex items-center gap-3`,children:[(0,y.jsx)(`div`,{className:`p-2 rounded-lg bg-indigo-500/10 border border-indigo-500/30 text-indigo-400`,children:(0,y.jsx)(r,{size:20})}),(0,y.jsxs)(`div`,{children:[(0,y.jsx)(`h2`,{className:`text-base font-bold text-white`,children:`Catálogo de Plantillas Marítimas Españolas`}),(0,y.jsx)(`p`,{className:`text-xs text-slate-400`,children:`Selecciona un flujo de trabajo preconfigurado para tu operativa de transitario`})]})]}),(0,y.jsx)(`button`,{onClick:()=>A(!1),className:`p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition`,children:(0,y.jsx)(u,{size:18})})]}),(0,y.jsx)(`div`,{className:`p-6 space-y-4 overflow-y-auto flex-1`,children:v.map(e=>(0,y.jsxs)(`div`,{role:`button`,tabIndex:0,className:`p-4 rounded-xl border transition-all cursor-pointer ${j.id===e.id?`bg-indigo-950/40 border-indigo-500 shadow-lg shadow-indigo-950/50`:`bg-slate-950/60 border-slate-800/80 hover:border-slate-700 hover:bg-slate-800/40`}`,onClick:()=>I(e),onKeyDown:t=>{(t.key===`Enter`||t.key===` `)&&(t.preventDefault(),I(e))},children:[(0,y.jsxs)(`div`,{className:`flex items-start justify-between gap-4 mb-2`,children:[(0,y.jsxs)(`div`,{children:[(0,y.jsxs)(`div`,{className:`flex items-center gap-2`,children:[(0,y.jsx)(`span`,{className:`px-2 py-0.5 rounded text-[10px] font-black tracking-wider uppercase ${e.category===`FCL`?`bg-blue-500/20 text-blue-400 border border-blue-500/40`:e.category===`LCL`?`bg-emerald-500/20 text-emerald-400 border border-emerald-500/40`:`bg-amber-500/20 text-amber-400 border border-amber-500/40`}`,children:e.category}),(0,y.jsx)(`h3`,{className:`text-sm font-bold text-white`,children:e.name})]}),(0,y.jsx)(`p`,{className:`text-xs text-slate-300 mt-1 leading-relaxed`,children:e.description})]}),(0,y.jsx)(`button`,{type:`button`,className:`shrink-0 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold shadow-md transition`,children:`Cargar en Lienzo`})]}),(0,y.jsxs)(`div`,{className:`grid grid-cols-1 md:grid-cols-2 gap-2 mt-3 pt-3 border-t border-slate-800/80 text-[11px] text-slate-400`,children:[(0,y.jsxs)(`div`,{className:`flex items-center gap-1.5`,children:[(0,y.jsx)(p,{size:12,className:`text-indigo-400 shrink-0`}),(0,y.jsxs)(`span`,{children:[(0,y.jsx)(`strong`,{className:`text-slate-300`,children:`Puertos:`}),` `,e.ports.join(`, `)]})]}),(0,y.jsxs)(`div`,{className:`flex items-center gap-1.5`,children:[(0,y.jsx)(i,{size:12,className:`text-emerald-400 shrink-0`}),(0,y.jsxs)(`span`,{children:[(0,y.jsx)(`strong`,{className:`text-slate-300`,children:`Tiempo:`}),` `,e.estimatedTransitTime]})]})]}),(0,y.jsx)(`div`,{className:`mt-2.5 flex flex-wrap gap-1.5`,children:e.milestones.map((e,t)=>(0,y.jsxs)(`span`,{className:`px-2 py-0.5 rounded-md bg-slate-900 border border-slate-800 text-[10px] text-slate-300 flex items-center gap-1`,children:[(0,y.jsx)(`span`,{className:`w-1 h-1 rounded-full bg-indigo-400`}),e]},t))})]},e.id))}),(0,y.jsxs)(`div`,{className:`px-6 py-3 bg-slate-950/60 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400`,children:[(0,y.jsx)(`span`,{children:`Haga clic en cualquier plantilla para transferirla al modelador visual activo.`}),(0,y.jsx)(`button`,{onClick:()=>A(!1),className:`px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-white transition`,children:`Cerrar`})]})]})}),(0,y.jsx)(`style`,{children:`
        /* Modeler visual overrides */
        .bjs-powered-by {
          display: none !important;
        }
        .djs-palette {
          background: #f8fafc !important;
          border: 1px solid #cbd5e1 !important;
          border-radius: 8px !important;
          box-shadow: 0 10px 15px -3px rgb(0 0 0 / 0.1) !important;
        }
        .djs-context-pad {
          background: #f8fafc !important;
          border-radius: 6px !important;
        }
      `})]})}export{C as default};